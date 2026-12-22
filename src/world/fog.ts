// Exponential fog that thins with height and warms towards the sun. Replaces three's fog chunk, so cars, smoke and every
// other fogged built-in material match the scenery. Import this before any material is compiled (index.ts does).
import { ShaderChunk, ShaderLib } from 'three';
/** Typed arrays are shared by reference when three clones uniform sets, so one write reaches every material. */
export const fogSun = { value: new Float32Array([0, 1, 0]) }, fogTint = { value: new Float32Array(3) }, fogShape = { value: new Float32Array([0.012, 0, 1]) }; // thinning per metre, base height, strength
ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogRay;\n#endif`;
ShaderChunk.fog_vertex = `#ifdef USE_FOG\n vFogDepth = - mvPosition.z;\n vFogRay = transpose( mat3( viewMatrix ) ) * mvPosition.xyz;\n#endif`;
ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
 uniform vec3 fogColor; varying float vFogDepth; varying vec3 vFogRay; uniform vec3 fogSun; uniform vec3 fogTint; uniform vec3 fogShape;
 #ifdef FOG_EXP2
  uniform float fogDensity;
 #else
  uniform float fogNear; uniform float fogFar;
 #endif
 vec4 fogAt( vec3 ray, float camY, float dens ) {
  float L = length( ray ), b = max( fogShape.x, 1e-5 ), dy = b * ray.y, base = exp( - b * max( camY - fogShape.y, -20. ) );
  float t = abs( dy ) > 1e-3 ? ( 1. - exp( - clamp( dy, -30., 30. ) ) ) / dy : 1.;
  float f = 1. - exp( - dens * L * base * t );
  float s = pow( max( dot( ray / max( L, 1e-3 ), fogSun ), 0. ), 8. );
  return vec4( fogColor + fogTint * s, clamp( f, 0., 1. ) * fogShape.z ); }
#endif`;
ShaderChunk.fog_fragment = `#ifdef USE_FOG
 #ifdef FOG_EXP2
  vec4 fogV = fogAt( vFogRay, cameraPosition.y, fogDensity );
 #else
  vec4 fogV = vec4( fogColor, smoothstep( fogNear, fogFar, vFogDepth ) );
 #endif
 gl_FragColor.rgb = mix( gl_FragColor.rgb, fogV.rgb, fogV.a );
#endif`;
for (const k of ['basic', 'lambert', 'phong', 'standard', 'toon', 'matcap', 'points', 'dashed', 'sprite', 'shadow', 'physical'] as const) { const l = (ShaderLib as any)[k]; if (l?.uniforms) Object.assign(l.uniforms, { fogSun, fogTint, fogShape }); }
/** Add to a ShaderMaterial that sets fog: true. */
export const fogUniforms = { fogSun, fogTint, fogShape };
