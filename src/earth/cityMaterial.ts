import * as THREE from 'three';
import { HAZE_PARS } from './sky';
import { rep, VARY, wire } from './materials';

/**
 * Surface scans for walls and roofs, one shared texture array. Layers: 0 plaster, 1 mouldy concrete, 2 newer clay tile,
 * 3 old clay tile, 4 corrugated sheet, 5 laterite: rgb = sqrt(colour / mean) / 2, a = height.
 * Layer 6 is grime: r rain streaks, g broad patches, b mould, a blotches.
 */
const PX = 512, LAYERS = 7;
const flat = (() => { const t = new THREE.DataArrayTexture(new Uint8Array(LAYERS * 4).fill(128), 1, 1, LAYERS); t.needsUpdate = true; return t; })();
const FACADE: { value: THREE.DataArrayTexture } = { value: flat };
let asked = false;
async function loadFacade(): Promise<void> {
  const read = async (url: string): Promise<Uint8ClampedArray> => {
    const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`);
    const im = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(PX, PX * LAYERS), x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(im, 0, 0); im.close(); return x.getImageData(0, 0, PX, PX * LAYERS).data;
  };
  const [rgb, h] = await Promise.all([read('/earth/facade/facade.jpg'), read('/earth/facade/facade_h.jpg')]);
  for (let i = 3; i < rgb.length; i += 4) rgb[i] = h[i - 3];
  const t = new THREE.DataArrayTexture(new Uint8Array(rgb.buffer as ArrayBuffer), PX, PX, LAYERS);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 2; t.needsUpdate = true;
  FACADE.value = t; flat.dispose();
}

const CITY_VERT = /* glsl */ `attribute float aSeed; attribute float aMat; attribute vec4 aCol; attribute vec2 aUv;
  varying vec4 vCol; varying vec2 vUvm; varying float vSeed; varying float vMat; varying vec3 vNw; varying vec2 vPhoto; uniform vec4 uPhotoTr;\n`;

const CITY_PARS = /* glsl */ `
  varying vec4 vCol; varying vec2 vUvm; varying float vSeed; varying float vMat; varying vec3 vNw; varying vec2 vPhoto;
  uniform sampler2D uPhoto; uniform float uHasPhoto; uniform vec4 uPhotoTr; uniform highp sampler2DArray uFacade;
  float h1(vec2 p){ p = fract(p*vec2(.1031,.1130)); p += dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*13.7); }
  // Antialiased strip between a and b. k is one over the edge width, worked out once: divisions, exp and pow are slow on small GPUs.
  float band(float x, float a, float b, float k){ return clamp((x-a)*k+.5,0.,1.)*clamp((b-x)*k+.5,0.,1.); }
  float fall(float x, float k){ x = max(1.-x*k, 0.); return x*x; }                                  // close to exp(-x*k*2)
  float box(vec2 q, vec4 r, vec2 w){ return band(q.x,r.x,r.y,w.x)*band(q.y,r.z,r.w,w.y); }
  vec3 cityGlow = vec3(0.); float cityBump = 0.; float cityH = .5;
`;

/**
 * One wall point. Cells are one window bay wide and one storey high; positions inside a cell are in metres.
 * The wall class and the number of storeys arrive packed in the vertex alpha: class * 32 + storeys.
 */
const CITY_WALL = /* glsl */ `
  float code = floor(vCol.a*255. + .5), cls = floor(code/32.), floors = code - cls*32.;
  float b1 = fract(vSeed*.61803), b2 = fract(vSeed*.75487), b3 = fract(vSeed*.56984);
  vec2 w = .5/(wm*.65), ws = .5/(wm*.65 + .03);
  float y = vUvm.y*3.1, over = (vUvm.y - floors)*3.1, topD = over > .02 ? max(1.1 - over, 0.) : -over;   // above the last storey: the parapet
  bool heritage = cls == 1., house = cls < 1.5, flats = cls == 2., shops = cls == 3., shed = cls == 4., holy = cls == 5., office = cls == 6.;
  float age = holy ? .40 : mix(.22, 1., b2*b2*b2);                                              // most are kept up, a few are left to the monsoon
  // sun in the wall's own frame: along, up, out
  vec3 sw = vec3(dot(uSun.xz, tang), uSun.y, dot(uSun, N)); float lit = step(.02, sw.z)*step(.01, sw.y);
  vec3 dirt = vec3(.060,.058,.048), algae = vec3(.055,.065,.038);
  // faded, patchy paint; then streaks from the top edge, mould on the shaded north side, splashed red soil at the foot
  float pale = dot(base, vec3(.3,.6,.1));
  base = mix(base, mix(vec3(pale), vec3(.62,.60,.55)*max(pale*1.35,.2), .5), smoothstep(.45,.9,gr.g)*.36*age);
  base *= mix(1., .82 + .36*gr.g, .35 + .4*age);
  float north = clamp(-N.z*.7 + .3, 0., 1.);
  if (vUvm.y < 0.) { base = vec3(.215,.115,.075)*mix(vec3(1.), tx, .9); }
  else {
    float run = smoothstep(.42,.80,gr.r);
    float weep = run*(fall(topD, .33) + .30*fall(topD, .083))*(house ? .55 : 1.);
    float mould = smoothstep(.40,.78, gr.b*.7 + north*.26 + .16*fall(topD, .62) + .20*fall(y, .55))*(.35+.65*north);
    if (heritage || holy) { float trim = max(band(topD,-1.,.24,w.y), band(topD,.34,.42,w.y)*.6); base = mix(base, vec3(.60,.58,.52)*mix(1.,.86,gr.g), trim*(1.-smoothstep(.5,1.5,pm))); }
    base *= 1. - .22*band(over, -.10, .03, w.y)*(1.-smoothstep(.6,1.6,pm))*step(floors, 30.);
    if (shed) { float ribs = abs(fract(alongM/.25)-.5)*2.; base *= mix(1., .72+.5*ribs, (1.-smoothstep(.06,.16,wm.x))*step(1.2,y)); }
    vec2 fade = smoothstep(vec2(.95), vec2(1.9,2.0), wm);
    if (over > .0) {} else if (vUvm.x > 1e-3 && min(fade.x, fade.y) >= 1.) {                                              // too far to tell windows apart: their mean tone only
      float cover = house || holy ? .13 : flats ? .22 : .28; vec3 R = reflect(-V, N);
      base = mix(base, vec3(.055,.055,.052), cover); cityGlow += mix(uHorizon*.30, uHorizon*.9, smoothstep(-.10,.12,R.y))*.16*cover*(1.-uNight*.8) + vec3(1.,.70,.38)*uNight*.5*cover*step(.3,b2);
    } else if (vUvm.x > 1e-3) {
      vec2 id = floor(vUvm), q = fract(vUvm)*vec2(2.9,3.1);
      float wallId = vSeed*.37 + floor(N.x*4.+4.53)*17. + floor(N.z*4.+4.53)*31.;
      float col = h1(vec2(id.x + 1., wallId)), cell = h1(id + vec2(wallId, 7.)), col2 = fract(col*57.31);
      bool ground = id.y < .5;
      // the opening: centre, half width, sill, head, depth. has = is there one
      float cx = 1.45 + (col2-.5)*(flats ? .7 : .45), hw = .50 + .12*b1, sill = .95, head = 2.15, deep = .16, has = step(.14, col), hwAvg = .5, balc = 0., surround = 0.;
      if (heritage)    { hw = .46 + .08*b1; sill = b1 > .55 ? .25 : .75; head = 2.35; surround = 1.; has = step(.06, col); }
      else if (house)  { surround = step(.72, b3); }
      else if (flats)  {
        hwAvg = .72; hw = b3 > .5 ? .85 : .66; sill = b1 > .5 ? .85 : 1.0;
        if (col < .16) { hw = .27; sill = 1.65; head = 2.2; has = 1.; cx = 1.45; }                    // bathroom ventilators
        else if (col < .30) has = 0.;
        else if (col > .80 && floors > 2.5 && !ground) { balc = 1.; hw = 1.24; cx = 1.45; sill = .10; head = 2.55; deep = .95; }
      }
      else if (shops)  { hw = b3 > .5 ? 1.05 : .74; hwAvg = .9; sill = .85; }
      else if (office) { hw = b3 > .6 ? 1.15 : .78; hwAvg = .9; sill = .90; head = 2.25; has = step(.08, col); }
      else if (holy)   { hw = .48; sill = .7; head = 2.5; surround = .7; has = step(.42, col); }
      bool shop = shops && ground, door = ground && !shop && col > .74 && balc < .5;
      if (shop) { hw = 1.26; cx = 1.45; sill = .12; head = 2.42; has = 1.; deep = .12; hwAvg = 1.2; }
      if (door) { hw = .5; sill = .02; head = 2.12; deep = .2; has = 1.; }
      // each axis fades to its own average once cells get smaller than about two pixels: no moire, same mean tone
      hw = mix(hw, hwAvg, fade.x); has = mix(has, .84, max(fade.x, fade.y));
      vec4 r = vec4(cx-hw, cx+hw, sill, head);
      vec2 cover = vec2(2.*hwAvg/2.9, (head-sill)/3.1);
      float mx = mix(band(q.x,r.x,r.y,w.x), cover.x, fade.x), my = mix(band(q.y,r.z,r.w,w.y), cover.y, fade.y), open = mx*my*has;
      float near = 1. - max(fade.x, fade.y);
      // white plaster surround of old Goan houses, sill ledge, floor band
      float ring = box(q, r + vec4(-.17,.17,-.13,.17), w)*surround*has*near; base = mix(base, vec3(.60,.585,.53)*(.8+.3*gr.g), ring*(1.-open));
      float ledge = band(q.y, sill-.10, sill, w.y)*band(q.x, r.x-.10, r.y+.10, w.x)*has*near*(door||shop||balc>.5 ? 0. : 1.); base = mix(base, base*1.12+.02, ledge);
      if (!house && !holy) base *= 1. - .16*band(q.y, -.01, .10, w.y)*(1.-fade.y)*step(.5, id.y);
      // monsoon streaks below sills
      float below = sill - .1 - q.y; weep += has*near*step(0., below)*band(q.x, r.x-.12, r.y+.12, 5.)*fall(max(below,0.), .9)*smoothstep(.30,.75,gr.r)*.75;
      // concrete sun shade and the shadow it throws: walk from the wall towards the sun until the shade's plane
      float shadeOut = (flats || shops || office || house) && !heritage && balc < .5 ? .5 : heritage ? .12 : 0., hy = head + .16;
      if (office && b1 > .4) { r.xy = vec2(-1., 4.); }
      float slab = band(q.y, head+.10, head+.19, w.y)*band(q.x, r.x-.22, r.y+.22, w.x)*step(.3, shadeOut)*has*near;
      float drop = hy - .05 - q.y, k = drop/max(sw.y,.05), sh = 0.;
      if (drop > 0.) sh = (1.-smoothstep(shadeOut-.06, shadeOut+.06, k*sw.z))*band(q.x + k*sw.x, r.x-.22, r.y+.22, ws.x)*lit*has;
      float dusk = step(0., drop)*band(q.x, r.x-.3, r.y+.3, 3.3)*fall(max(drop,0.), 1.4)*step(.3,shadeOut)*has;      // occlusion under the shade
      r.xy = vec2(cx-hw, cx+hw);
      base = mix(base, base*.90+.015, slab);
      base *= 1. - near*(.45*sh*step(.1,shadeOut) + .22*dusk);
      // pipes on blank bays, air conditioner boxes beside windows
      if (near > .02 && !house && !holy) {
        if (has < .5) { float p = band(q.x, 1.38, 1.50, w.x) + band(q.x, 1.62, 1.70, w.x); base = mix(base, vec3(.20,.20,.19), p*.75*near); base *= 1. - .3*near*band(q.x - sw.x*.1, 1.50, 1.60, ws.x); }
        else if (cell < .20 && balc < .5 && !shop && !door) {
          vec4 a = vec4(cx-.42, cx+.42, .14, .70); vec2 f = q - vec2(cx-.10, .42);
          base *= 1. - .45*near*box(q, a + vec4(-.02,.10,-.22,0.), ws);
          vec3 ac = mix(vec3(.50,.50,.47), vec3(.09), clamp((.19-length(f))*w.x+.5,0.,1.)*.8); base = mix(base, ac*(.7+.4*gr.g), box(q, a, w)*near);
        }
      }
      if (open > .003) {
        // look through the opening to a plane set back by its depth: what shows is reveal or glass
        vec3 v3 = vec3(dot(V.xz, tang), V.y, max(dot(V, N), .12)); vec2 p = q - v3.xy/v3.z*deep*near;
        float in1 = mix(1., box(p, r, w), near);
        vec2 e = min(p - r.xz, r.yw - p); float ao = mix(.80, smoothstep(-.02, .30, min(e.x, e.y))*.45 + .55, near);
        vec2 s = p + sw.xy/max(sw.z,.05)*deep; float inSun = mix(.6, box(s, r, ws)*(1.-sh), near);
        float tone = fract(cell*91.7), pane = fract(vSeed*.137);
        vec3 back, frameC = pane < .34 ? vec3(.115,.060,.034) : pane < .62 ? vec3(.46,.45,.41) : pane < .8 ? vec3(.16,.17,.17) : vec3(.075,.105,.085);
        float glass = 1.;
        if (shop) {
          float up = step(.42, cell);                                                               // some shutters are rolled up
          vec3 paint = tone < .3 ? vec3(.10,.16,.24) : tone < .6 ? vec3(.30,.31,.30) : tone < .8 ? vec3(.09,.17,.13) : vec3(.26,.10,.07);
          back = mix(paint*(.75+.5*abs(fract(p.y/.11)-.5)*2.*(1.-smoothstep(.04,.09,wm.y)))*(.7+.5*gr.g), vec3(.035,.032,.028) + .10*vec3(tone, fract(tone*7.), fract(tone*13.))*step(p.y,1.3), up); glass = .25*up;
        } else if (door) { back = frameC*(.7+.4*gr.r); glass = 0.; }
        else {
          float n = hw > .8 ? 3. : 2., gx = fract((p.x-r.x)/(2.*hw)*n)*(2.*hw)/n, pw = 2.*hw/n;
          float bars = 1. - band(gx, .035, pw-.035, w.x)*band(p.y, r.z+.05, r.w-.05, w.y); if (heritage) bars = max(bars, band(fract((p.y-r.z)/.42)*.42, .0, .035, w.y));
          vec3 curtain = mix(vec3(.045,.047,.046), mix(vec3(.30,.27,.22), vec3(.16,.19,.21), fract(tone*5.)), step(.52, tone)*.6);
          back = mix(curtain, frameC, bars*mix(.35, .9, near)); glass = 1.-bars*near;
          if ((heritage || house) && tone > .55 && balc < .5) { back = frameC*(.75 + .45*abs(fract(p.y/.09)-.5)*2.*(1.-smoothstep(.03,.07,wm.y))); glass = 0.; }  // closed louvred shutters
          if (balc > .5) { back = mix(base*.55, vec3(.035), band(p.x, cx-.6, cx+.6, w.x)*step(p.y, 2.2)); glass = 0.; }
        }
        back *= mix(.42, 1., inSun);
        vec3 inner = mix(base*mix(.45, .8, step(p.y, r.z)), back, in1)*ao;
        if (balc > .5) {                                                                            // railing in the wall plane: bars or a painted parapet
          float solid = step(.5, b1), rail = solid*band(q.y, .0, .95, w.y) + (1.-solid)*max(band(q.y,.90,.97,w.y), band(q.y,.05,.95,w.y)*mix(.35, band(fract(q.x/.13)*.13,.0,.03,w.x), 1.-smoothstep(.04,.10,wm.x)));
          inner = mix(inner, solid > .5 ? vCol.rgb*vCol.rgb*.85*(.75+.35*gr.g) : vec3(.10), clamp(rail, 0., 1.)*near);
        }
        base = mix(base, inner, open);
        // sky and town mirrored in the panes, each pane hung a little differently
        vec3 R = reflect(-V, normalize(N + vec3(fract(cell*37.)-.5, fract(cell*71.)-.5, tone-.5)*.09)); float fq = 1. - clamp(dot(V,N),0.,1.); fq *= fq; float fr = .13 + .72*fq*fq;
        vec3 mir = mix(uHorizon*.30, mix(uHorizon*.9, uZenith, clamp(R.y*1.6,0.,1.)), smoothstep(-.10,.12,R.y));
        cityGlow += mir*fr*glass*in1*open*(1.-uNight*.8);
        float on = step(.52, h1(id*1.7+vSeed*.31)); vec3 warm = mix(vec3(1.,.62,.26), vec3(.86,.92,1.), step(.72, h1(id.yx+vSeed)));
        cityGlow += warm*uNight*mix(.6*step(.3,b2), on*in1*(.4+.6*step(.0,glass)), near)*open;
      }
      if (shop) {                                                                                   // sign boards over the shops
        float sg = band(q.y, 2.50, 3.0, w.y)*mix(band(q.x,.10,2.80,w.x), .9, fade.x)*(1.-fade.y*.6), sh1 = fract(cell*17.3);
        vec3 sc = sh1 < .3 ? vec3(.50,.49,.46) : sh1 < .5 ? vec3(.30,.07,.05) : sh1 < .7 ? vec3(.07,.13,.26) : sh1 < .85 ? vec3(.42,.30,.08) : vec3(.06,.18,.11);
        sc = mix(sc, vec3(.5), band(q.y,2.66,2.84,w.y)*band(q.x,.5,2.3,w.x)*step(.45,h1(floor(vec2(q.x/.14,1.))+id*3.))*(1.-smoothstep(.05,.14,wm.x))*.8);
        base = mix(base, sc*(.7+.4*gr.g), sg*step(.25, cell)); cityGlow += sc*uNight*sg*.5;
      }
      base = mix(base, base*.94, fade.x*fade.y);
    }
    base = mix(base, dirt, clamp(weep*age*.62, 0., .8));
    base = mix(base, algae, clamp(mould*age*.62, 0., .7));
    base = mix(base, vec3(.17,.115,.075), (fall(y, 1.3)*.55*(.4+gr.g) + band(y,-.1,.10,ws.y)*.2)*mix(.6,1.,age));
    // contact shade at the ground, darkness and shadow under the eaves
    base *= mix(.60, 1., smoothstep(-.1, 1.4, y));
    if (house) { float d = max(topD-.15, 0.); base *= 1. - .50*fall(d, 1.65) - .32*lit*(1.-smoothstep(.45,.62, d*sw.z/max(sw.y,.05)))*(1.-smoothstep(1.,2.5,pm)); }
    base *= mix(vec3(1.), tx, .85);
  }
  cityBump = .012;
`;

const CITY_FRAG = /* glsl */ `
  vec3 base = vCol.rgb*vCol.rgb*(.8 + .2*vCol.rgb); vec3 N = normalize(vNw); vec3 V = normalize(cameraPosition - vWp);
  vec2 local = vPhoto/uPhotoTr.xy, tang = normalize(vec2(-N.z, N.x) + vec2(1e-5, 0.));
  bool wall = vMat < .5, tileM = vMat > .5 && vMat < 1.5, slabM = vMat > 1.5 && vMat < 2.5, plain = vMat > 2.5 && vMat < 3.5, sheet = vMat > 3.5 && vMat < 4.5, upright = abs(N.y) < .5;
  float alongM = dot(local, tang);
  // surface coordinates in metres; roofs run up the slope
  vec2 su = tileM || sheet ? vec2(vUvm.x, -vUvm.y) : upright ? vec2(alongM, -vWp.y) : local;
  float old = step(.42, fract(vSeed*.0713));
  float layer = wall ? (vUvm.y < 0. ? 5. : 0.) : tileM ? 2. + old : sheet ? 4. : 1.;
  float span = wall ? (vUvm.y < 0. ? 1.6 : 2.4) : tileM ? mix(2.6, 3.6, old) : sheet ? 2.4 : 4.2;
  vec4 t = texture(uFacade, vec3(su/span + fract(vSeed*vec2(.0173,.0291)), layer)); vec3 tx = t.rgb*t.rgb*4.; cityH = t.a;
  vec4 gr = texture(uFacade, vec3(su/vec2(9.,upright ? 7. : 9.) + fract(vSeed*vec2(.031,.047)), 6.));
  vec2 gx_ = dFdx(vPhoto), gy_ = dFdy(vPhoto);                                                      // taken outside the branches
  vec2 wm = max(fwidth(vUvm)*vec2(2.9,3.1), vec2(1e-3)); float pm = wm.y;
  if (wall) {
    ${CITY_WALL}
  } else {
    vec3 ph = pow(textureGrad(uPhoto, vPhoto, gx_, gy_).rgb, vec3(.92))*1.22; float k = vCol.a*uHasPhoto;
    if (tileM) {
      base = mix(base, ph, k);
      base *= mix(vec3(1.), tx, .95);
      base *= .80 + .40*gr.g;                                                                       // whole courses weather differently
      float moss = smoothstep(.42,.80, gr.b*.75 + .22*clamp(.5 - N.z,0.,1.) + .12*gr.a);
      base = mix(base, vec3(.052,.050,.036), moss*mix(.28,.58,old)); base = mix(base, base*vec3(1.22,1.02,.92), smoothstep(.70,.86,gr.g)*(1.-moss)*.6);
      base *= .80 + .20*smoothstep(0., .45, vUvm.y);
      cityBump = .05;
    } else if (slabM) {
      base = mix(base, mix(vec3(dot(ph, vec3(.3,.6,.1))), ph, .72), k);
      base *= mix(vec3(1.), vec3(dot(tx, vec3(.34))), .42)*(.88 + .24*gr.g);
      float pool = smoothstep(.50,.60,gr.a*.6+gr.g*.4)*(1.-smoothstep(.60,.72,gr.a*.6+gr.g*.4));    // rings left by standing rain
      base = mix(base, base*.76, pool*.45); base = mix(base, vec3(.055,.056,.044), smoothstep(.52,.9,gr.b)*.30);
      cityBump = .015;
    } else if (plain) {
      float soot = upright ? (smoothstep(.45,.85,gr.r)*.34 + smoothstep(.5,.9,gr.b + .2*clamp(-N.z,0.,1.))*.40)*(.35+.65*fract(vSeed*.0137)) : smoothstep(.45,.85,gr.b)*.35;
      base *= mix(vec3(1.), tx, .55); base = mix(base, vec3(.060,.058,.048), soot*smoothstep(.02,.25,base.g));
      cityBump = .01;
    } else if (sheet) {
      base = mix(base, ph, k); float ribs = abs(fract(vUvm.x/.36)-.5)*2., a = 1.-smoothstep(.08,.24,wm.x*(1./2.9));
      base *= mix(1., .70 + .52*ribs, a); base *= mix(vec3(1.), tx, .55)*(.86+.28*gr.g);
      base = mix(base, vec3(.16,.075,.040), smoothstep(.55,.95,gr.b)*.45);
      cityBump = .01;
    } else {                                                                                         // solar panels
      vec2 c = abs(fract(vUvm/vec2(1.02,1.65))-.5)*vec2(1.02,1.65), cw = wm/vec2(2.9,3.1)*.7;
      float rim = max(smoothstep(.485-cw.x,.485+cw.x,c.x), smoothstep(.80-cw.y,.80+cw.y,c.y)); base = mix(vec3(.010,.016,.034), vec3(.32), rim*.8);
      vec3 R = reflect(-V, N); cityGlow += mix(uHorizon, uZenith, clamp(R.y*1.5,0.,1.))*(.04+.6*pow(1.-clamp(dot(V,N),0.,1.),4.))*(1.-rim)*(1.-uNight*.8);
    }
  }
  diffuseColor.rgb = max(base, 0.);
`;

/** Bump from the scan's height, in metres, so close walls and tiles catch the sun. Fades out before it can shimmer. */
const CITY_NORMAL = /* glsl */ `#include <normal_fragment_maps>
  vec3 bx = dFdx(-vViewPosition), by = dFdy(-vViewPosition); vec2 bh = vec2(dFdx(cityH), dFdy(cityH)); float bumpEye = vViewPosition.z;
  if (bumpEye < 260.) {
    bh *= cityBump*(1. - smoothstep(90., 260., bumpEye));
    vec3 r1 = cross(by, normal), r2 = cross(normal, bx); float det = dot(bx, r1);
    vec3 g = sign(det)*(bh.x*r1 + bh.y*r2); float gl = length(g), lim = abs(det)*.9; if (gl > lim) g *= lim/max(gl, 1e-9);
    normal = normalize(abs(det)*normal - g + normal*1e-9);
  }
`;

/** Walls with set-back windows, clay tiles, slabs and sheets; roofs carry the aerial photo. */
export function cityMaterial(photo: THREE.Texture | null, tr: THREE.Vector4): THREE.MeshLambertMaterial {
  if (!asked) { asked = true; loadFacade().catch((e) => console.warn('facade scans missing, plain walls used', e)); }
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const own = { uPhoto: { value: photo }, uPhotoTr: { value: tr }, uHasPhoto: { value: photo ? 1 : 0 }, uFacade: FACADE };
  m.userData.own = own;
  m.onBeforeCompile = (s) => {
    wire(s); Object.assign(s.uniforms, own);
    s.vertexShader = VARY + CITY_VERT + rep(s.vertexShader, '#include <project_vertex>', `#include <project_vertex>
      vWp = (modelMatrix * vec4(transformed, 1.)).xyz; vCol = aCol; vUvm = aUv / 256.; vSeed = aSeed; vMat = floor(aMat * 127. + .5); vNw = normal; vPhoto = vWp.xz * uPhotoTr.xy + uPhotoTr.zw;`);
    s.fragmentShader = VARY + HAZE_PARS + CITY_PARS + rep(rep(rep(s.fragmentShader, '#include <map_fragment>', CITY_FRAG), '#include <normal_fragment_maps>', CITY_NORMAL),
      '#include <opaque_fragment>', `outgoingLight += cityGlow;\n#include <opaque_fragment>\n gl_FragColor.rgb = goaHaze(gl_FragColor.rgb, vWp);`);
  };
  m.customProgramCacheKey = () => 'city2';
  return m;
}
