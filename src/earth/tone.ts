import * as THREE from 'three';

/**
 * Film-like tone mapping: AgX rolls bright colours off gently (no neon walls or leaves), but on its own it is flat,
 * so contrast, a little warmth and colour go back in afterwards. Must be imported before any material compiles.
 */
const FROM = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
if (chunk.includes(FROM)) {
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(FROM, /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
  vec3 c = pow( max( AgXToneMapping( color ), 0. ), vec3( 1. / 2.2 ) );
  c = mix( c, c * c * ( 3. - 2. * c ), .55 );
  float l = dot( c, vec3( .2126, .7152, .0722 ) );
  c = max( mix( vec3( l ), c, 1.24 ), 0. ) * vec3( 1.012, 1., .985 );
  return clamp( pow( c, vec3( 2.2 ) ), 0., 1. );
}`);
} else if (!chunk.includes('c * c * ( 3.')) throw new Error('three.js tone mapping chunk changed');
export const TONE = THREE.CustomToneMapping;
