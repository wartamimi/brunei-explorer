import * as THREE from 'three';
import {
  FACADE_LAYERS,
  GROUND_LAYERS,
  ROOF_LAYERS,
  asphalt,
  boardwalk,
  concrete,
  facadeLayer,
  groundLayer,
  noiseRG,
  paving,
  roofLayer,
  waterNormals,
  type Pixels,
} from './TextureSynth';

/**
 * GPU textures for the streamed world, synthesised at start-up from TextureSynth (no
 * third-party images). Resolution scales with the quality preset.
 */
export interface WorldTextureSet {
  ground: THREE.DataArrayTexture;
  facades: THREE.DataArrayTexture;
  roofs: THREE.DataArrayTexture;
  asphaltMajor: THREE.DataTexture;
  asphaltMinor: THREE.DataTexture;
  paving: THREE.DataTexture;
  concrete: THREE.DataTexture;
  wood: THREE.DataTexture;
  waterNormal: THREE.DataTexture;
  noise: THREE.DataTexture;
  dispose(): void;
}

function tex2d(p: Pixels, anisotropy: number, srgb = true): THREE.DataTexture {
  const t = new THREE.DataTexture(p.data, p.width, p.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function texArray(layers: Pixels[], anisotropy: number): THREE.DataArrayTexture {
  const w = layers[0]!.width;
  const h = layers[0]!.height;
  const data = new Uint8Array(w * h * 4 * layers.length);
  layers.forEach((l, i) => data.set(l.data, i * w * h * 4));
  const t = new THREE.DataArrayTexture(data, w, h, layers.length);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** `detail` 0 = low, 1 = medium, 2 = high. */
export function createWorldTextures(detail: number, anisotropy: number): WorldTextureSet {
  const g = detail >= 2 ? 256 : detail === 1 ? 256 : 128;
  const fw = detail >= 2 ? 256 : 128;
  const ground = texArray(Array.from({ length: GROUND_LAYERS }, (_, i) => groundLayer(i, g)), anisotropy);
  const facades = texArray(Array.from({ length: FACADE_LAYERS }, (_, i) => facadeLayer(i, fw, fw * 2)), anisotropy);
  const roofs = texArray(Array.from({ length: ROOF_LAYERS }, (_, i) => roofLayer(i, g)), anisotropy);
  const set: WorldTextureSet = {
    ground,
    facades,
    roofs,
    asphaltMajor: tex2d(asphalt(g, true), anisotropy),
    asphaltMinor: tex2d(asphalt(Math.min(g, 128), false), anisotropy),
    paving: tex2d(paving(Math.min(g, 128)), anisotropy),
    concrete: tex2d(concrete(128), anisotropy),
    wood: tex2d(boardwalk(Math.min(g, 128)), anisotropy),
    waterNormal: tex2d(waterNormals(256), 1, false),
    noise: tex2d(noiseRG(128), 1, false),
    dispose() {
      for (const t of [ground, facades, roofs, set.asphaltMajor, set.asphaltMinor, set.paving, set.concrete, set.wood, set.waterNormal, set.noise]) t.dispose();
    },
  };
  return set;
}
