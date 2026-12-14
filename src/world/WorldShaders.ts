import * as THREE from 'three';

/**
 * Shader patches for the world materials (MeshStandardMaterial + onBeforeCompile), so the
 * streamed world keeps three.js lighting, shadows and fog while adding texture splatting,
 * facade styles, night windows, water ripples, wet surfaces and wind.
 */

export interface WorldUniforms {
  uTime: { value: number };
  /** 0 = day, 1 = night: lit windows. */
  uNight: { value: number };
  /** 0 = dry, 1 = soaked: darker, glossier surfaces in the rain. */
  uWet: { value: number };
  /** 0 = calm, 1 = windy: tree sway. */
  uWind: { value: number };
  /** Sky horizon / zenith colours: fake reflections when there is no environment map (Low). */
  uSkyH: { value: THREE.Color };
  uSkyZ: { value: THREE.Color };
}

export function createWorldUniforms(): WorldUniforms {
  return { uTime: { value: 0 }, uNight: { value: 0 }, uWet: { value: 0 }, uWind: { value: 0.3 }, uSkyH: { value: new THREE.Color(0xc3d9ea) }, uSkyZ: { value: new THREE.Color(0x2f72c9) } };
}

type Shader = THREE.WebGLProgramParametersWithUniforms;

const WORLD_POS_VERT = /* glsl */ `
#include <project_vertex>
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

/** Explicit-LOD sampling helper: cheaper than textureGrad on low-end / software GPUs. */
const MIP_FN = /* glsl */ `
float mipLevel(vec2 dx, vec2 dy, vec2 size) {
  vec2 a = dx * size;
  vec2 b = dy * size;
  return max(0.0, 0.5 * log2(max(dot(a, a), dot(b, b))));
}`;

const WET_FRAG = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.35, uWet * WET_GLOSS);
`;

function base(m: THREE.Material, key: string, u: WorldUniforms, extra: Record<string, THREE.IUniform>, patch: (s: Shader) => void): void {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, extra);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <project_vertex>', WORLD_POS_VERT);
    s.fragmentShader = s.fragmentShader.replace(
      '#include <common>',
      `#include <common>
varying vec3 vWPos;
uniform float uTime;
uniform float uNight;
uniform float uWet;
uniform float uWind;
uniform vec3 uSkyH;
uniform vec3 uSkyZ;
// Analytic sky reflection for presets without an environment map.
vec3 fakeSkyReflection(vec3 nW, float strength) {
  vec3 v = normalize(cameraPosition - vWPos);
  vec3 r = reflect(-v, nW);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(nW, v), 0.0), 5.0);
  return mix(uSkyH, uSkyZ, clamp(r.y * 1.4, 0.0, 1.0)) * fres * strength;
}`,
    );
    patch(s);
  };
  m.customProgramCacheKey = () => `world-${key}`;
}

/** Wet-surface darkening + gloss for any world material (roads, paths, bridges). */
export function patchWet(m: THREE.MeshStandardMaterial, key: string, u: WorldUniforms, gloss = 1): void {
  base(m, `wet-${key}`, u, {}, (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <roughnessmap_fragment>', WET_FRAG.replace('WET_GLOSS', gloss.toFixed(2)))
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(1.0, 0.62, uWet);');
  });
}

/**
 * Major roads: wetness plus procedural lane markings from the `aux` attribute (width in
 * metres, one-way flag): edge lines, a dashed centre line on two-way roads and dashed lane
 * lines, anti-aliased with fwidth so they stay clean at a distance.
 */
export function patchRoad(m: THREE.MeshStandardMaterial, u: WorldUniforms): void {
  base(m, 'road-major', u, {}, (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aux;\nvarying vec2 vRoad;\nvarying vec2 vRoadUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aux;\nvRoadUv = uv;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vRoad;
varying vec2 vRoadUv;
float roadLine(float x, float c, float hw, float aa) {
  return 1.0 - smoothstep(hw - aa, hw + aa, abs(x - c));
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float W = max(vRoad.x, 2.0);
  float across = vRoadUv.x * W;
  float along = vRoadUv.y * W;
  float aa = max(fwidth(across), 0.002) * 0.75;
  float dash = step(fract(along / 9.0), 0.36);
  float m = roadLine(across, 0.35, 0.07, aa) + roadLine(across, W - 0.35, 0.07, aa);
  // one-way: lanes of ~3.4 m; two-way: an even count split by the centre line
  float lanes = vRoad.y > 0.5 ? max(1.0, floor((W - 0.7) / 3.4 + 0.5)) : 2.0 * max(1.0, floor((W - 0.7) / 6.8 + 0.5));
  for (int i = 1; i < 6; i++) {
    float fi = float(i);
    if (fi >= lanes) break;
    m += roadLine(across, 0.35 + fi * (W - 0.7) / lanes, 0.06, aa) * dash;
  }
  // fade with distance (fwidth grows) so far roads do not turn grey
  m = clamp(m, 0.0, 1.0) * (1.0 - smoothstep(0.08, 0.3, aa));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.82, 0.78), m * 0.85);
}
diffuseColor.rgb *= mix(1.0, 0.62, uWet);`,
      )
      .replace('#include <roughnessmap_fragment>', WET_FRAG.replace('WET_GLOSS', '1.00'));
  });
}

/** Satellite colour layer uniforms shared by the terrain material (see SatelliteLayer). */
export interface SatelliteUniforms {
  tSat: THREE.IUniform<THREE.Texture>;
  /** 1 / (slots * chunkSize). */
  uSatScale: THREE.IUniform<number>;
  /** 0 = procedural ground only, 1 = satellite colour where available. */
  uSatOn: THREE.IUniform<number>;
  /** Mean linear colour of each ground layer (grass, forest, sand, urban, rock): detail = sample / mean. */
  uGroundMean: THREE.IUniform<THREE.Vector3[]>;
}

/**
 * Terrain: four splat layers from the `aux` weights (grass, forest floor, sand, urban
 * ground) plus rock on steep slopes, sampled at two scales against visible tiling.
 */
export function patchTerrain(m: THREE.MeshStandardMaterial, u: WorldUniforms, ground: THREE.DataArrayTexture, noise: THREE.Texture, twoScale: boolean, sat: SatelliteUniforms): void {
  base(m, `terrain-${twoScale ? 2 : 1}`, u, { tGround: { value: ground }, tNoise: { value: noise }, ...sat }, (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aux;\nvarying vec4 vAux;\nvarying float vUpY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux;\nvUpY = normal.y;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform highp sampler2DArray tGround;
uniform sampler2D tNoise;
uniform sampler2D tSat;
uniform float uSatScale;
uniform float uSatOn;
uniform vec3 uGroundMean[5];
varying vec4 vAux;
varying float vUpY;
float satA = 0.0;
#define SAT_GAIN 0.9
#define SAT_SATURATION 1.3
#define SAT_HAZE vec3(0.041, 0.074, 0.047)
#define SAT_WARM vec3(1.05, 1.0, 0.84)
#define SAT_NEAR 0.45
${twoScale ? '#define TWO_SCALE' : ''}
${MIP_FN}
vec3 groundSample(float layer, vec2 a, vec2 b, vec2 ax, vec2 ay) {
#ifdef TWO_SCALE
  vec3 c = textureGrad(tGround, vec3(a, layer), ax, ay).rgb;
#else
  vec3 c = textureLod(tGround, vec3(a, layer), mipLevel(ax, ay, vec2(${ground.image.width.toFixed(1)}))).rgb;
#endif
#ifdef TWO_SCALE
  vec3 c2 = textureGrad(tGround, vec3(b, layer), ax * 0.29, ay * 0.29).rgb;
  c = mix(c, c2, 0.4);
#endif
  return c;
}`,
      )
      .replace(
        '#include <map_fragment>',
        `{
  vec2 ta = vWPos.xz * 0.125;
  vec2 tb = vWPos.xz * 0.03625 + vec2(0.37, 0.11);
  vec2 ax = dFdx(ta);
  vec2 ay = dFdy(ta);
  vec2 nz = texture2D(tNoise, vWPos.xz * 0.0021).rg;
#ifdef TWO_SCALE
  float fine = texture2D(tNoise, vWPos.xz * 0.023).r;
#else
  float fine = nz.y;
#endif
  // break up the coarse land-cover boundaries with noise
  vec4 w = vAux * (0.7 + 0.6 * vec4(fine, 1.0 - fine, nz.y, 1.0 - nz.y));
  w = max(w, 0.0);
  w /= max(dot(w, vec4(1.0)), 1e-4);
  vec3 g = vec3(0.0);
#ifdef TWO_SCALE
  if (w.x > 0.01) g += w.x * groundSample(0.0, ta, tb, ax, ay);
  if (w.y > 0.01) g += w.y * groundSample(1.0, ta, tb, ax, ay);
  if (w.z > 0.01) g += w.z * groundSample(2.0, ta, tb, ax, ay);
  if (w.w > 0.01) g += w.w * groundSample(3.0, ta, tb, ax, ay);
#else
  // Low preset: only the two strongest layers (2 fetches instead of up to 4).
  float i1 = 0.0; float w1 = w.x;
  if (w.y > w1) { i1 = 1.0; w1 = w.y; }
  if (w.z > w1) { i1 = 2.0; w1 = w.z; }
  if (w.w > w1) { i1 = 3.0; w1 = w.w; }
  vec4 rest = w * vec4(notEqual(vec4(0.0, 1.0, 2.0, 3.0), vec4(i1)));
  float i2 = 0.0; float w2 = rest.x;
  if (rest.y > w2) { i2 = 1.0; w2 = rest.y; }
  if (rest.z > w2) { i2 = 2.0; w2 = rest.z; }
  if (rest.w > w2) { i2 = 3.0; w2 = rest.w; }
  g = groundSample(i1, ta, tb, ax, ay);
  if (w2 > 0.02) g = mix(g, groundSample(i2, ta, tb, ax, ay), w2 / (w1 + w2));
#endif
  float slope = 1.0 - clamp(vUpY, 0.0, 1.0);
  float rock = smoothstep(0.2, 0.34, slope + (fine - 0.5) * 0.12);
  if (rock > 0.01) g = mix(g, groundSample(4.0, ta, tb, ax, ay), rock);
  vec3 proc = g;
  // large-scale brightness / hue variation
  proc *= 0.82 + 0.36 * nz.x;
  proc = mix(proc, proc * vec3(1.06, 1.0, 0.86), smoothstep(0.55, 0.8, nz.y) * 0.6);
  // Real colour from the Sentinel-2 composite; the ground layers only add close-range detail
  // (sample / layer mean, so their own hue does not shift the satellite colour).
  vec4 sat = texture2D(tSat, vWPos.xz * uSatScale);
  // Near the camera the hand-made ground layers carry more of the colour: 15 m satellite pixels are
  // blurry up close, while far away the real colours carry the landscape.
  float camDist = length(vWPos.xz - cameraPosition.xz);
  // alpha: 0 = no image, 0.5..1 = image with 0..100 % vegetation (ESA WorldCover)
  float veg = clamp(sat.a * 2.0 - 1.0, 0.0, 1.0);
  satA = clamp(sat.a * 2.0, 0.0, 1.0) * uSatOn * mix(SAT_NEAR, 1.0, smoothstep(40.0, 350.0, camDist));
  if (satA > 0.004) {
    vec3 mean = w.x * uGroundMean[0] + w.y * uGroundMean[1] + w.z * uGroundMean[2] + w.w * uGroundMean[3];
    mean = mix(mean, uGroundMean[4], rock);
    vec3 detail = clamp(g / max(mean, vec3(0.02)), 0.0, 3.0);
    detail = mix(vec3(dot(detail, vec3(0.3333))), detail, 0.5);
    // TCI/255 -> albedo: gain, soft highlight knee (roofs/concrete), saturation back
    // (L2A true colour is slightly hazy)
    // dark-object haze removal, then gain
    vec3 alb = max(sat.rgb - SAT_HAZE, 0.0) * SAT_GAIN * SAT_WARM;
    alb = alb / (1.0 + alb * 2.0);
    float al = dot(alb, vec3(0.2126, 0.7152, 0.0722));
    // vegetation: mixed pixels (canopy, lawn, roofs) read grey at 20 m; push them back to green
    alb = mix(alb, al * vec3(0.78, 1.12, 0.55), veg * 0.45);
    alb = max(mix(vec3(al), alb, mix(SAT_SATURATION, 2.0, veg)), 0.0);
    // large-scale variation is real now; keep only a touch of the procedural one
    alb *= 0.92 + 0.16 * nz.x;
    proc = mix(proc, alb * detail, satA);
  }
  diffuseColor.rgb *= proc;
}`,
      )
      .replace('#include <color_fragment>', '#if defined( USE_COLOR )\ndiffuseColor.rgb *= mix(vColor.rgb, vec3(1.0), satA);\n#endif\ndiffuseColor.rgb *= mix(1.0, 0.68, uWet);')
      .replace('#include <roughnessmap_fragment>', WET_FRAG.replace('WET_GLOSS', '0.7'));
  });
}

/**
 * Building walls: per-building facade style from `aux` (integer part = layer, fraction =
 * seed), ground floor vs upper floors, glass that reflects the sky, ambient occlusion at the
 * base and randomly lit windows at night.
 */
export function patchFacade(m: THREE.MeshStandardMaterial, u: WorldUniforms, facades: THREE.DataArrayTexture, lite: boolean): void {
  const fw = facades.image.width.toFixed(1);
  const fh = facades.image.height.toFixed(1);
  const sample = (dx: string, dy: string): string =>
    lite
      ? `textureLod(tFacade, vec3(fract(fUv.x), tV, fStyle), mipLevel(${dx}, ${dy}, vec2(${fw}, ${fh})))`
      : `textureGrad(tFacade, vec3(fract(fUv.x), tV, fStyle), ${dx}, ${dy})`;
  base(m, `facade-${lite ? 'lite' : 'full'}`, u, { tFacade: { value: facades } }, (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aux;\nvarying float vAux;\nvarying vec2 vFacadeUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux;\nvFacadeUv = uv;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform highp sampler2DArray tFacade;
varying float vAux;
${MIP_FN}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
varying vec2 vFacadeUv;`,
      )
      .replace(
        '#include <map_fragment>',
        `float fStyle = floor(vAux + 0.001);
float fSeed = floor(fract(vAux) * 64.0 + 0.5);
vec2 fUv = vFacadeUv;
float fFloor = floor(fUv.y);
float fV = fract(fUv.y);
float tV = fFloor < 0.5 ? fV * 0.5 : 0.5 + fV * 0.5;
vec2 fdx = dFdx(fUv) * vec2(1.0, 0.5);
vec2 fdy = dFdy(fUv) * vec2(1.0, 0.5);
vec4 fTex = ${sample('fdx', 'fdy')};
float glassM = smoothstep(0.75, 0.95, fTex.a);
float wallM = 1.0 - smoothstep(0.2, 0.4, fTex.a);
vec3 fCol = fTex.rgb * mix(vec3(1.0), vColor.rgb, wallM);
float aoH = fUv.y * 3.2;
fCol *= mix(0.5, 1.0, smoothstep(0.4, 2.6, aoH));
fCol *= mix(1.0, 0.75, uWet * wallM);
diffuseColor.rgb *= fCol;`,
      )
      .replace('#include <color_fragment>', '')
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.07, glassM);
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.5, uWet);`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.45, glassM);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec2 cell = floor(fUv);
  float r = hash12(cell + vec2(fSeed * 17.0, fSeed * 5.0));
  // coarse mip of the glass mask: whole panes glow, no louvre/grille aliasing
  float paneM = smoothstep(0.6, 0.9, ${sample('fdx * 6.0', 'fdy * 6.0')}.a);
  float isCurtain = step(1.5, fStyle) * step(fStyle, 2.5);
  float lit = step(r, mix(0.38, 0.22, isCurtain)) * paneM * uNight;
  vec3 warm = mix(vec3(1.0, 0.7, 0.4), vec3(0.7, 0.82, 1.0), step(0.78, fract(r * 7.13)));
  float interior = 0.55 + 0.45 * smoothstep(0.0, 1.0, fV);
  totalEmissiveRadiance += warm * lit * interior * (0.3 + 0.3 * fract(r * 13.7)) * mix(1.0, 0.6, isCurtain);
#ifndef USE_ENVMAP
  totalEmissiveRadiance += fakeSkyReflection(normalize((vec4(normal, 0.0) * viewMatrix).xyz), 0.7) * glassM * (1.0 - lit);
#endif
}`,
      );
  });
}

/** Roofs: corrugated metal, clay tiles, concrete or rusty zinc by the `aux` style. */
export function patchRoof(m: THREE.MeshStandardMaterial, u: WorldUniforms, roofs: THREE.DataArrayTexture): void {
  base(m, 'roof', u, { tRoof: { value: roofs } }, (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aux;\nvarying float vAux;\nvarying vec2 vRoofUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux;\nvRoofUv = uv;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler2DArray tRoof;\nvarying float vAux;\nvarying vec2 vRoofUv;')
      .replace(
        '#include <map_fragment>',
        `float rStyle = floor(vAux + 0.001);
diffuseColor.rgb *= texture(tRoof, vec3(vRoofUv, rStyle)).rgb;
diffuseColor.rgb *= mix(1.0, 0.7, uWet);
float rMetal = rStyle < 0.5 ? 1.0 : 0.0;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.42, rMetal);
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.4, uWet);`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.45, rMetal);');
  });
}

/**
 * Water: two scrolling ripple normal maps in world space (no UVs needed), faded with
 * distance against specular aliasing; rain adds small fast ripples.
 */
export function patchWater(m: THREE.MeshStandardMaterial, key: string, u: WorldUniforms, normals: THREE.Texture, scale: number, lite: boolean): void {
  base(m, `water-${key}-${lite ? 'lite' : 'full'}`, u, { tWaterN: { value: normals } }, (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tWaterN;\nvec3 waterNW = vec3(0.0, 1.0, 0.0);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
#ifndef USE_ENVMAP
totalEmissiveRadiance += fakeSkyReflection(waterNW, 0.85);
#endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{
  vec2 p = vWPos.xz;
  vec3 n1 = texture2D(tWaterN, p * ${(0.045 * scale).toFixed(4)} + uTime * vec2(0.010, 0.006)).xyz * 2.0 - 1.0;
  vec2 d = n1.xy * 0.9;
  ${lite ? '' : `d = n1.xy * 0.6 + (texture2D(tWaterN, p * ${(0.13 * scale).toFixed(4)} + uTime * vec2(-0.012, 0.016)).xy * 2.0 - 1.0) * 0.5;`}
  if (uWet > 0.01) d += (texture2D(tWaterN, p * 0.9 + uTime * vec2(0.21, -0.17)).xy * 2.0 - 1.0) * uWet * 0.6;
  float dist = length(vWPos - cameraPosition);
  d *= 0.9 / (1.0 + dist * 0.01);
  waterNW = normalize(vec3(d.x, 1.0, d.y));
  normal = normalize((viewMatrix * vec4(waterNW, 0.0)).xyz);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.32, clamp(length(vWPos - cameraPosition) / 1800.0, 0.0, 1.0));`,
      );
  });
}

/** Trees: wind sway scaled with height and per-instance colour variation. */
export function patchTree(m: THREE.MeshStandardMaterial, u: WorldUniforms): void {
  base(m, 'tree', u, {}, (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;\nvarying float vTreeVar;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
#ifdef USE_INSTANCING
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 ip = vec3(0.0);
#endif
  vTreeVar = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float sw = max(0.0, position.y - 1.5) * (0.010 + 0.03 * uWind);
  float ph = uTime * (1.3 + uWind) + ip.x * 0.21 + ip.z * 0.13;
  transformed.x += sin(ph) * sw + sin(ph * 2.7 + position.z) * sw * 0.25;
  transformed.z += cos(ph * 0.8) * sw * 0.6;
}`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTreeVar;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= mix(vec3(0.82, 0.92, 0.78), vec3(1.12, 1.08, 0.92), vTreeVar);
diffuseColor.rgb *= mix(1.0, 0.8, uWet);`,
      );
  });
}
