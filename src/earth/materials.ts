import * as THREE from 'three';
import { HAZE_PARS, U } from './sky';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
export const wire = (s: Shader) => Object.assign(s.uniforms, U);
export const VARY = 'varying vec3 vWp;\n';
export const rep = (src: string, a: string, b: string) => {
  if (!src.includes(a)) throw new Error(`shader chunk missing: ${a}`);
  return src.replace(a, b);
};

/** Aerial perspective for ordinary three materials (landmarks, vehicles). */
export function addHaze(m: THREE.Material): void {
  if (m.userData.haze || m instanceof THREE.ShaderMaterial) return;
  m.userData.haze = true;
  const old = m.onBeforeCompile.bind(m), key = `haze|${m.customProgramCacheKey()}`; // keep materials with their own shader edits apart
  m.onBeforeCompile = (s, r) => {
    old(s, r); wire(s);
    if (!s.vertexShader.includes('#include <project_vertex>') || !s.fragmentShader.includes('#include <opaque_fragment>')) return;
    s.vertexShader = VARY + rep(s.vertexShader, '#include <project_vertex>', `#include <project_vertex>
      { vec4 q = vec4(transformed, 1.);
      #ifdef USE_INSTANCING
        q = instanceMatrix * q;
      #endif
      vWp = (modelMatrix * q).xyz; }`);
    s.fragmentShader = VARY + HAZE_PARS + rep(s.fragmentShader, '#include <opaque_fragment>', '#include <opaque_fragment>\n gl_FragColor.rgb = goaHaze(gl_FragColor.rgb, vWp);');
  };
  m.customProgramCacheKey = () => key;
}

/** Small tileable normal map made from random directional waves. */
function waveTexture(): THREE.DataTexture {
  const N = 256, d = new Uint8Array(N * N * 4), w: number[][] = [];
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 42; i++) { const f = 1 + Math.floor(rnd() ** 1.6 * 22), a = rnd() * 6.283; const kx = Math.round(Math.cos(a) * f), ky = Math.round(Math.sin(a) * f); w.push([kx, ky, rnd() * 6.283, 1 / (1 + Math.hypot(kx, ky))]); }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let gx = 0, gy = 0, h = 0;
    for (const [kx, ky, p, a] of w) { const t = ((kx * x + ky * y) / N) * 6.283185 + p; gx += kx * a * Math.cos(t); gy += ky * a * Math.cos(t); h += a * Math.sin(t); }
    const i = (y * N + x) * 4;
    d[i] = 128 + Math.max(-127, Math.min(127, gx * 15)); d[i + 1] = 128 + Math.max(-127, Math.min(127, gy * 15)); d[i + 2] = 128 + Math.max(-127, Math.min(127, h * 42)); d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
export const WAVES = { value: waveTexture() };
/** Four independent octaves of tileable value noise, one per channel: a single fetch replaces dozens of hashes. */
function noiseTexture(): THREE.DataTexture {
  const N = 128, d = new Uint8Array(N * N * 4); let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let c = 0; c < 4; c++) {
    const g = Array.from({ length: 32 * 32 }, rnd), at = (x: number, y: number) => g[(y & 31) * 32 + (x & 31)];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / 4, v = y / 4, i = Math.floor(u), j = Math.floor(v), f = u - i, h = v - j, a = f * f * (3 - 2 * f), b = h * h * (3 - 2 * h);
      d[(y * N + x) * 4 + c] = 255 * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
    }
  }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
/** 32 noise cells per repeat: sample at p * frequency / 32. */
export const NOISE = { value: noiseTexture() };

/** Blurred open-sea mask: surf and clear water belong to the sea, not to ponds and creeks. */
export const SEA = { tex: { value: null as THREE.Texture | null }, tr: { value: new THREE.Vector4() } };

/** Scanned ground close-ups (scripts/earth/05_ground.py): green grass, dry grass, laterite, sand, leaf litter, concrete, asphalt. */
const GROUND = { value: blankGround() };
function blankGround(): THREE.DataArrayTexture { const t = new THREE.DataArrayTexture(new Uint8Array(7 * 4).fill(188), 1, 1, 7); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; }
const GROUND_ON = { value: 0 };
export async function loadGround(aniso: number): Promise<void> {
  const r = await fetch('/earth/ground.webp'); if (!r.ok) return;
  const im = await createImageBitmap(await r.blob()), N = im.width, c = new OffscreenCanvas(N, im.height), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(im, 0, 0); im.close();
  const t = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, N, c.height).data.buffer), N, N, c.height / N);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = Math.min(4, aniso); t.needsUpdate = true;
  GROUND.value.dispose(); GROUND.value = t; GROUND_ON.value = 1;
}

/** Aerial photo on relief, with living water wherever the shoreline distance field says so. */
export function terrainMaterial(map: THREE.Texture, water: THREE.Texture, tr: THREE.Vector4, unit: number): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ map });
  const own = { uWater: { value: water }, uWaterTr: { value: tr }, uWaterUnit: { value: unit }, uWaves: WAVES, uSea: SEA.tex, uSeaTr: SEA.tr, uGround: GROUND, uGroundOn: GROUND_ON, uNoise: NOISE };
  m.userData.own = own;
  m.onBeforeCompile = (s) => {
    wire(s); Object.assign(s.uniforms, own);
    s.vertexShader = VARY + rep(s.vertexShader, '#include <project_vertex>', '#include <project_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.)).xyz;');
    s.fragmentShader = VARY + HAZE_PARS + /* glsl */ `
      uniform sampler2D uNoise;
 uniform sampler2D uWater, uWaves, uSea; uniform vec4 uWaterTr, uSeaTr; uniform float uWaterUnit; uniform highp sampler2DArray uGround; uniform float uGroundOn;
 // scan divided by its own mean: 1 on average, so that the photo keeps the say over tone and it fades by itself through the mipmaps
 vec3 gMean(float l){ return l < .5 ? vec3(.324,.238,.103) : l < 1.5 ? vec3(.429,.306,.201) : l < 2.5 ? vec3(.132,.046,.024) : l < 3.5 ? vec3(.151,.117,.075) : l < 4.5 ? vec3(.295,.177,.052) : vec3(.258,.236,.194); }
 vec3 gScan(float l, vec2 q, float mixer){ vec3 a = texture(uGround, vec3(q/2.6, l)).rgb, b = texture(uGround, vec3(vec2(q.x*.8-q.y*.6, q.x*.6+q.y*.8)/7.3 + .37, l)).rgb; return mix(a, b, mixer) / gMean(l); }
    ` + rep(rep(s.fragmentShader, '#include <map_fragment>', /* glsl */ `#include <map_fragment>
      vec3 photo = diffuseColor.rgb; float gd = length(vWp - cameraPosition);
      {
        float far1 = smoothstep(900., 5000., gd);
        vec3 soft1 = texture2D(map, vMapUv, 2.).rgb; photo = max(photo + (photo - soft1) * .28 * (1. - far1), photo * .5);
        // shade in the photo is blue-green; ground is not
        float l0 = dot(photo, vec3(.25,.65,.10)), veg = smoothstep(-.01, .035, photo.g - max(photo.r, photo.b)*.98);
        photo.b = mix(photo.b, min(photo.b, max(photo.r, photo.g)*.62), .85*(1. - smoothstep(.10, .28, l0)));
        photo.r = mix(photo.r, max(photo.r, photo.g*.74), .8*(1. - smoothstep(.10, .30, l0)));
        photo.b = mix(photo.b, min(photo.b, photo.g*.40), .8*veg); photo.r = mix(photo.r, max(photo.r, photo.g*.70), .7*veg);   // leaves: olive like the trees standing on it, not teal
        float near = uGroundOn * (1. - smoothstep(500., 1500., gd));
        if (near > 0.) {
          float close = 1. - smoothstep(60., 420., gd);
          vec3 lo = mix(photo, texture2D(map, vMapUv, 2.6).rgb, .45*close); lo.b = min(lo.b, max(lo.r, lo.g)*.86); lo.r = max(lo.r, lo.g*.72);
          float l = max(dot(lo, vec3(.25,.65,.10)), .02), red = lo.r / max(lo.g, .01), n = texture2D(uNoise, vWp.xz*(.21/32.)).r, m = texture2D(uNoise, vWp.xz*(.047/32.) + .3).g;
          float wG = smoothstep(.93, 1.08, lo.g/max(lo.r,.01)) , wS = smoothstep(.26, .42, l) * smoothstep(1.02, 1.12, red) * (1.-smoothstep(1.5,1.8,red)), wR = smoothstep(1.34, 1.62, red), wC = (1.-smoothstep(.04,.12, abs(lo.r-lo.b)/l)) * smoothstep(.10,.2,l);
          float layer = wR > .5 ? 2. : wS > .5 ? 3. : wC > .5 ? 5. : wG + (n-.5)*.7 > .5 ? (l < .055 + .03*m ? 4. : 0.) : 1.;
          vec3 scan = gScan(layer, vWp.xz, smoothstep(.35,.65, texture2D(uNoise, vWp.xz*(.6/32.)).b));
          vec3 own = scan * gMean(layer); own *= clamp(l / max(dot(gMean(layer), vec3(.25,.65,.10)), .01), .25, 1.5);   // the scan's own colour at the photo's brightness
          vec3 toned = lo * mix(vec3(1.), scan, .9);
          photo = mix(photo, mix(toned, own, .38*close), near);
          photo *= mix(1., .82 + .36*m, near*.6);
        }
        photo = pow(max(photo, 0.), vec3(.92)) * 1.22;
      }
      diffuseColor.rgb = photo;`), '#include <opaque_fragment>', /* glsl */ `
      vec2 wuv = vWp.xz * uWaterTr.xy + uWaterTr.zw; float sd = (texture2D(uWater, wuv).r * 255. - 128.) * uWaterUnit;
      if (uWaterUnit > 4. && (wuv.x < .004 || wuv.y < .004 || wuv.x > .996 || wuv.y > .996)) {        // past the mapped area: read the sea off the photo
        vec3 q = texture2D(map, vMapUv, 1.).rgb; sd = 1500. * (smoothstep(1.2, 1.7, q.b / (q.r + .0015)) * 2. - 1.); if ((wuv.x < -.03 && wuv.y > .02) || max(q.r, q.g) < .002) sd = 1500.;
      }
      vec2 suv = vWp.xz * uSeaTr.xy + uSeaTr.zw; float open_ = (suv.x < 0. || suv.y < 0. || suv.x > 1. || suv.y > 1.) ? 1. : texture2D(uSea, suv).r;
      float dist = length(vWp - cameraPosition);
      float soft = max(1.6 * uWaterUnit, dist * .0011);
      float wet = smoothstep(-soft, soft, sd);
      if (wet > 0.) {
        vec3 V = (cameraPosition - vWp) / dist; vec2 p = vWp.xz;
        vec2 w1 = texture2D(uWaves, p/38. + uTime*vec2(.017,.011)).xy, w2 = texture2D(uWaves, p/143. - uTime*vec2(.006,.009)).xy, w3 = texture2D(uWaves, p/9.5 + uTime*vec2(-.05,.035)).xy;
        vec2 g = (w1-.5)*.55 + (w2-.5)*.6 + (w3-.5)*.4 * exp(-dist/500.);
        g *= mix(1., .16, smoothstep(250., 6000., dist)) * mix(.5, 1., open_);
        vec3 n = normalize(vec3(-g.x*.42, 1., -g.y*.42));
        float nv = max(dot(n, V), .02), fres = .02 + .98 * pow(1. - nv, 5.); vec3 R = reflect(-V, n); R.y = abs(R.y);
        vec3 sky = mix(uHorizon, uZenith, 1. - exp(-R.y * 3.2));
        float day = 1. - uNight * .93; float light = day * (.35 + .65 * clamp(uSun.y * 2.2, 0., 1.)) * (1. - uRain * .25);
        vec3 soft_ = texture2D(map, vMapUv, 6.).rgb;
        float sea = smoothstep(.04, .98, open_); float murk = 1. - sea;
        vec3 deep = mix(vec3(.012,.095,.155), vec3(.055,.105,.075), murk), shal = mix(vec3(.05,.30,.30), vec3(.16,.19,.11), murk);
        float off = max(sd, 0.);
        // the fine shore map ends at 127 m: stop there on the coarse one too, and keep the photo's tile tones out of the sea, or tiles show as seams
        vec3 body = mix(shal, deep, 1. - exp(-min(off, 120.) / 55.)); body = mix(body, soft_ * 1.1, .16 * (1. - sea)) * light;
        if (dist > 5000.) { float hi = smoothstep(5000., 25000., dist) * sea;                                      // from high up: pale shelf water, currents and drift
        float d1 = texture2D(uWaves, p/52000. + .2).b, d2 = texture2D(uWaves, p/17000. + .6).b;
        body = mix(body, vec3(.035,.17,.20) * light, hi * exp(-off/420.) * .75); body *= 1. + hi * ((d1-.5)*.55 + (d2-.5)*.3); }
        vec3 wcol = mix(body, sky, clamp(fres * .85, 0., 1.));
        float spec = pow(max(dot(R, uSun), 0.), 240.) * 5. + pow(max(dot(R, uSun), 0.), 26.) * .16;
        wcol += uSunCol * spec * (1. - uRain * .8) * mix(1., .35, uNight);
        // surf: lines that roll towards the shore and break up
        float br = texture2D(uWaves, p/61. + uTime*.004).b, sw = sin(off*.30 + uTime*.85 + br*9.);
        float foam = smoothstep(.72,1.,sw) * smoothstep(34.,6.,off) * smoothstep(.40,.62,br) + smoothstep(4.5,.5,off + (br-.5)*5.)*.65;
        foam *= smoothstep(4200., 700., dist) * sea;
        wcol = mix(wcol, vec3(.88,.93,.95) * light, clamp(foam, 0., .85));
        outgoingLight = mix(outgoingLight, wcol, wet);
      }
      #include <opaque_fragment>
      gl_FragColor.rgb = goaHaze(gl_FragColor.rgb, vWp);`);
  };
  m.customProgramCacheKey = () => 'terrain';
  return m;
}

/** Asphalt ribbons: scanned grain, worn wheel tracks, red dust creeping in from soft edges, lamps at night. */
export function roadMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  m.onBeforeCompile = (s) => {
    wire(s); Object.assign(s.uniforms, { uGround: GROUND, uGroundOn: GROUND_ON, uNoise: NOISE });
    // normal.x carries the side of the road (-1 left, 1 right); the surface itself faces up
    s.vertexShader = VARY + 'attribute float aSeed; attribute vec4 aCol; attribute vec2 aUv; varying vec4 vCol; varying vec2 vUvm; varying float vCls; varying float vSide;\n' + rep(rep(s.vertexShader, '#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.); vSide = sign(normal.x);'), '#include <project_vertex>', '#include <project_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.)).xyz; vCol = aCol; vUvm = aUv/256.; vCls = aSeed;');
    s.fragmentShader = VARY + HAZE_PARS + `varying vec4 vCol; varying vec2 vUvm; varying float vCls; varying float vSide; uniform highp sampler2DArray uGround; uniform float uGroundOn; vec3 lamp = vec3(0.);
      uniform sampler2D uNoise;\n` + rep(rep(s.fragmentShader, '#include <map_fragment>', /* glsl */ `
      float eye = length(vWp - cameraPosition), ax = abs(vUvm.x), hw = max(fwidth(vUvm.x), .02), half_ = fwidth(vUvm.x) / max(fwidth(vSide), 1e-6);
      float edge = half_ - ax;                                                                  // metres to the edge of the ribbon
      float n1 = texture2D(uNoise, vWp.xz*(.9/32.)).r, n2 = texture2D(uNoise, vWp.xz*(.13/32.) + .4).g, n3 = texture2D(uNoise, vWp.xz*(3.7/32.)).b;
      float minor = smoothstep(2.5, 4.5, vCls), track = step(4.5, vCls), oneway = step(vCol.a, .75);
      float a = smoothstep(.1, mix(.5, 1.1, minor) , edge - (n1*.7 + n3*.3)*mix(.45, .9, minor) + hw);
      vec3 base = pow(vCol.rgb, vec3(2.2)) * mix(vec3(1.), vec3(1.05,1.,.93), .6);
      vec3 grain = mix(vec3(1.), texture(uGround, vec3(vWp.xz/3.1, 6.)).rgb / 0.115, uGroundOn * (1. - track));
      vec3 dirt = mix(vec3(1.), texture(uGround, vec3(vWp.xz/2.7, 2.)).rgb / vec3(.132,.046,.024), uGroundOn);
      base *= mix(vec3(1.), clamp(grain, .3, 2.2), .75) * (.84 + .32*n2);
      base *= 1. + .10 * (1. - track) * (1. - smoothstep(.35, .75, abs(ax - half_*.45)));       // polished wheel tracks
      vec3 dust = vec3(.255,.150,.095) * mix(vec3(1.), dirt, .7);
      base = mix(base, dust, max((1. - smoothstep(.3, mix(1.1, 1.7, minor), edge)) * (.25 + .6*n1) * mix(.7,1.,minor), track*.55));
      float paint = 0.;
      if (vCls < 2.5 && half_ > 2.6) { paint = (1.-smoothstep(.07, .07+hw, ax)) * mix(step(.6, fract(vUvm.y/8.)), 1., step(vCls,.5)*(1.-oneway));
        if (vCls < 1.5) paint = max(paint, 1.-smoothstep(.06, .06+hw, abs(edge - .85))); }
      paint *= smoothstep(.18, .5, n3*.55 + n1*.45 + .12) * (1.-smoothstep(.25,.9,hw));
      base = mix(base, vec3(.60,.58,.52), paint*.8);
      lamp = vec3(1.,.66,.34) * uNight * step(vCls, 3.5) * (.035 + .30 * exp(-pow((fract(vUvm.y/40.)-.5)*40./8.,2.) - pow((ax - half_*.55)/5., 2.))) * clamp(grain, .5, 1.5);
      diffuseColor.rgb = base;
      diffuseColor.a = a * (1.-smoothstep(1100., 2600., eye)) * mix(.94, .62, track);
      if (a < .3 || diffuseColor.a < .01) discard;`), '#include <opaque_fragment>', 'outgoingLight += lamp;\n#include <opaque_fragment>\n gl_FragColor.rgb = goaHaze(gl_FragColor.rgb, vWp);');
  };
  m.customProgramCacheKey = () => 'road';
  return m;
}
