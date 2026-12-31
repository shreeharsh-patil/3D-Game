import * as THREE from 'three';
import { LAT0, LON0, clamp, lerp } from './geo';

/** Shared by every material so that land, water, buildings and sky always agree on the light. */
export const U = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uSun: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
  uSunCol: { value: new THREE.Color() },
  uZenith: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uGlow: { value: new THREE.Color() },
  uHaze: { value: 1 / 60000 },
  uCloud: { value: 0.15 },
  uRain: { value: 0 },
  uGrade: { value: 1 },
};

export const HAZE_PARS = /* glsl */ `
uniform vec3 uSun, uHorizon, uGlow, uZenith, uSunCol; uniform float uHaze, uNight, uTime, uCloud, uRain, uGrade;
vec3 goaHaze(vec3 c, vec3 wp){
  vec3 d = wp - cameraPosition; float l = length(d); vec3 v = d / max(l, .001);
  // thinner air higher up: integrate an exponential atmosphere along the ray
  float k = 1. / 1500.; float ay = cameraPosition.y * k, dy = v.y * l * k;
  float dens = exp(-max(ay, 0.)) * (abs(dy) < .001 ? 1. : (1. - exp(-dy)) / dy);
  float f = 1. - exp(-l * uHaze * clamp(dens, 0., 3.));
  float s = max(dot(v, uSun), 0.);
  return mix(c, uHorizon + uGlow * (.35 * s * s + pow(s, 12.)), f * .985);
}
`; // must end in a newline: three.js shaders start with #define

/** Sun direction in local axes (x east, y up, z south) for any moment. */
export function sunDirection(date: Date, lat = LAT0, lon = LON0): THREE.Vector3 {
  const R = Math.PI / 180, d = date.getTime() / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * R, L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R, e = 23.439 * R;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const ha = ((280.46061837 + 360.98564736629 * d + lon) * R) - ra, la = lat * R;
  const up = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
  const east = -Math.cos(dec) * Math.sin(ha), north = Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(ha);
  return new THREE.Vector3(east, up, -north).normalize();
}

interface Key { e: number; sun: number; si: number; amb: number; ground: number; ai: number; zen: number; hor: number; glow: number; night: number; exp: number }
const KEYS: Key[] = [
  { e: -14, sun: 0x9db8ff, si: 1.0, amb: 0x6c8ccc, ground: 0x232c44, ai: 1.15, zen: 0x040814, hor: 0x111b30, glow: 0x000000, night: 1, exp: 1.12 },
  { e: -6, sun: 0x9db8ff, si: 0.8, amb: 0x8496c8, ground: 0x3a3a50, ai: 1.7, zen: 0x142448, hor: 0x6a5468, glow: 0x7a3a20, night: 0.8, exp: 1.1 },
  { e: 0, sun: 0xff9a58, si: 2.6, amb: 0xb8bcd8, ground: 0x6a5a56, ai: 2.7, zen: 0x31528c, hor: 0xe09a72, glow: 0xff8a3c, night: 0.3, exp: 1.06 },
  { e: 7, sun: 0xffc27e, si: 5.2, amb: 0xcad4ea, ground: 0x7c6c5a, ai: 2.7, zen: 0x3a71b4, hor: 0xe3c4a4, glow: 0xffa85a, night: 0, exp: 1.02 },
  { e: 20, sun: 0xffe9c8, si: 4.7, amb: 0xcadcf2, ground: 0x7a7662, ai: 2.2, zen: 0x2f74c0, hor: 0xc0d6e6, glow: 0x9a7a50, night: 0, exp: 1 },
  { e: 60, sun: 0xfff6e8, si: 3.7, amb: 0xcfe2f6, ground: 0x7c7a66, ai: 1.7, zen: 0x2468b8, hor: 0xb4d3ea, glow: 0x504838, night: 0, exp: 1 },
];
const ca = new THREE.Color(), cb = new THREE.Color();
const mixHex = (out: THREE.Color, a: number, b: number, t: number) => out.copy(ca.setHex(a)).lerp(cb.setHex(b), t);

export class Sky {
  readonly dome: THREE.Mesh;
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x666655, 1.4);
  exposure = 1;
  elevation = 45;

  constructor() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: U,
      vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
        varying vec3 vD; uniform vec3 uSun,uSunCol,uZenith,uHorizon,uGlow; uniform float uTime,uNight,uCloud,uRain;
        float h2(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
        float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*n2(p); p=p*2.03+17.1; a*=.5; } return s; }
        void main(){
          vec3 d = normalize(vD); float y = max(d.y, 0.); float s = max(dot(d,uSun),0.);
          vec3 c = mix(uHorizon, uZenith, 1.-exp(-y*4.2));
          c += uGlow*(.35*s*s*exp(-y*5.) + pow(s,12.)*.6*exp(-y*2.));
          float disc = smoothstep(.99965,.9998,s); c += uSunCol*(disc*(1.-uNight)*8. + pow(s,900.)*.8*(1.-uNight*.8)); c += disc*uNight*vec3(.8,.85,.95);
          if(d.y > .012){
            vec2 q = d.xz/(d.y+.12)*1.15 + uTime*.0016; float cov = mix(.62,.28,uCloud);
            float f = fbm(q*1.7); float k = smoothstep(cov,cov+.26,f)*smoothstep(.012,.16,d.y);
            float lit = clamp(fbm(q*1.7+uSun.xz*.18)-f+.62,0.,1.);
            vec3 cc = mix(uHorizon*.72, uSunCol*.34+uHorizon*.75, lit); c = mix(c, cc*mix(1.,.55,uRain), k*mix(.75,.95,uCloud));
            if(uNight>.2){ vec2 g=floor(d.xz/(d.y+.4)*240.); float st=step(.9972,h2(g)); c += st*(.4+.6*h2(g+3.))*(uNight-.2)*(1.-k)*vec3(.8,.88,1.); }
          }
          c = max(mix(vec3(dot(c, vec3(.2126,.7152,.0722))), c, 1.3), 0.);
          gl_FragColor = vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 5;
  }

  set(dir: THREE.Vector3, cloud: number, rain: number): void {
    const e = Math.asin(clamp(dir.y, -1, 1)) * (180 / Math.PI);
    this.elevation = e;
    let i = 0;
    while (i < KEYS.length - 2 && e > KEYS[i + 1].e) i++;
    const a = KEYS[i], b = KEYS[i + 1], t = clamp((e - a.e) / (b.e - a.e), 0, 1);
    const dull = clamp(cloud * 0.45 + rain * 0.45, 0, 0.85);
    mixHex(this.sun.color, a.sun, b.sun, t); mixHex(this.hemi.color, a.amb, b.amb, t); mixHex(this.hemi.groundColor, a.ground, b.ground, t);
    this.sun.intensity = lerp(a.si, b.si, t) * (1 - dull); this.hemi.intensity = lerp(a.ai, b.ai, t) * (1 + dull * 0.35);
    mixHex(U.uZenith.value, a.zen, b.zen, t); mixHex(U.uHorizon.value, a.hor, b.hor, t); mixHex(U.uGlow.value, a.glow, b.glow, t);
    U.uGlow.value.multiplyScalar((1 - dull) * 0.7);
    const grey = cb.setRGB(0.42, 0.47, 0.52).multiplyScalar(1 - lerp(a.night, b.night, t) * 0.9);
    U.uZenith.value.lerp(grey, dull); U.uHorizon.value.lerp(grey, dull * 0.8);
    U.uNight.value = lerp(a.night, b.night, t);
    U.uCloud.value = cloud; U.uRain.value = rain; U.uHaze.value = (1 / 58000) * (1 + dull * 1.6);
    this.exposure = lerp(a.exp, b.exp, t);
    // Below the horizon the same lamp plays the moon
    const v = U.uSun.value.copy(dir);
    if (e < -3) v.set(-dir.x * 0.6 + 0.25, Math.max(0.45, -dir.y), -dir.z * 0.6 - 0.2).normalize();
    else if (v.y < 0.045) { v.y = 0.045; v.normalize(); }
    U.uSunCol.value.copy(this.sun.color);
  }
}
