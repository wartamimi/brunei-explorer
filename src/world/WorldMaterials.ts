import * as THREE from 'three';
import type { QualitySettings } from '../performance/QualityManager';
import type { MeshGroup } from './ChunkBuilder';
import { setLandmarkNight } from './LandmarkModels';
import { createWorldTextures, type WorldTextureSet } from './WorldTextures';
import { Diagnostics, type ShaderFailure } from '../core/Diagnostics';
import { createWorldUniforms, patchFacade, patchRoad, patchRoof, patchTerrain, patchTree, patchWater, patchWet, type SatelliteUniforms, type WorldUniforms } from './WorldShaders';

/**
 * Shared materials for every streamed chunk (one material per mesh group keeps draw calls
 * and shader programs low). Textures are synthesised at start-up (TextureSynth): no
 * third-party image assets.
 */
export class WorldMaterials {
  readonly byGroup: Record<MeshGroup, THREE.Material>;
  readonly tree: THREE.MeshStandardMaterial;
  readonly lampPost: THREE.MeshStandardMaterial;
  readonly lampHead: THREE.MeshStandardMaterial;
  readonly ocean: THREE.MeshStandardMaterial;
  readonly uniforms: WorldUniforms;
  /** Satellite colour inputs of the terrain shader; empty (alpha 0) until setSatellite. */
  readonly satellite: SatelliteUniforms;
  readonly textures: WorldTextureSet;
  private readonly disposables: { dispose(): void }[] = [];
  private night = 0;
  private rainTarget = 0;
  private windTarget = 0.3;
  private lastTime = 0;
  private disposed = false;
  /** Patched materials with their shader key and a plain colour to fall back to. */
  private readonly patched: { m: THREE.MeshStandardMaterial; key: string; color: number }[] = [];

  constructor(q: QualitySettings) {
    const detail = q.level === 'high' ? 2 : q.level === 'medium' ? 1 : 0;
    const t = createWorldTextures(detail, q.anisotropy);
    this.textures = t;
    const u = createWorldUniforms();
    this.uniforms = u;

    const std = (p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial(p);
      this.disposables.push(m);
      return m;
    };
    const decal = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };

    const none = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    none.needsUpdate = true;
    this.disposables.push(none);
    this.satellite = { tSat: { value: none }, uSatScale: { value: 0 }, uSatOn: { value: 0 }, uGroundMean: { value: t.groundMean } };
    const terrain = std({ vertexColors: true, roughness: 0.95 });
    patchTerrain(terrain, u, t.ground, t.noise, detail > 0, this.satellite);
    const walls = std({ vertexColors: true, roughness: 0.88, emissive: 0x000000 });
    patchFacade(walls, u, t.facades, detail === 0);
    const roofs = std({ vertexColors: true, roughness: 0.8 });
    patchRoof(roofs, u, t.roofs);
    const water = std({ color: 0x2e4a40, roughness: 0.06, metalness: 0.0 });
    patchWater(water, 'river', u, t.waterNormal, 1, detail === 0);
    this.ocean = std({ color: 0x1d4656, roughness: 0.07, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 });
    patchWater(this.ocean, 'ocean', u, t.waterNormal, 0.6, detail === 0);
    const roadsMajor = std({ map: t.asphaltMajor, roughness: 0.88, ...decal });
    patchRoad(roadsMajor, u);
    const roadsMinor = std({ map: t.asphaltMinor, roughness: 0.9, ...decal });
    patchWet(roadsMinor, 'minor', u);
    const paths = std({ map: t.paving, roughness: 0.85, ...decal });
    patchWet(paths, 'paths', u);
    const bridges = std({ map: t.concrete, roughness: 0.85, side: THREE.DoubleSide });
    patchWet(bridges, 'bridges', u, 0.6);
    const wood = std({ map: t.wood, roughness: 0.9, side: THREE.DoubleSide });
    patchWet(wood, 'wood', u, 0.5);

    this.byGroup = {
      terrain,
      walls,
      wallsPlain: walls,
      roofs,
      roadsMajor,
      roadsMinor,
      paths,
      bridges,
      wood,
      water,
    };
    this.tree = std({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
    patchTree(this.tree, u);
    const fb = (m: THREE.MeshStandardMaterial, color: number): void => {
      this.patched.push({ m, key: m.customProgramCacheKey(), color });
    };
    fb(terrain, 0x7d9150);
    fb(walls, 0xe2ddd2);
    fb(roofs, 0xa0a0a0);
    fb(water, 0x3f6a66);
    fb(this.ocean, 0x2f6478);
    for (const m of [roadsMajor, roadsMinor, paths, bridges, wood]) fb(m, 0xffffff);
    fb(this.tree, 0xffffff);
    Diagnostics.onShaderFailure((f) => this.handleShaderFailure(f));
    this.lampPost = std({ color: 0x5a5f66, roughness: 0.5, metalness: 0.6 });
    this.lampHead = std({ color: 0xf6efd8, emissive: 0xffd58a, emissiveIntensity: 0.1 });
  }

  /** Use a streamed satellite colour texture on the terrain (null = procedural ground only). */
  setSatellite(tex: THREE.Texture | null, uvScale = 0): void {
    if (tex) this.satellite.tSat.value = tex;
    this.satellite.uSatScale.value = uvScale;
    this.satellite.uSatOn.value = tex ? 1 : 0;
  }

  /** 0 = day, 1 = night. Drives lit windows and street lamps. */
  setNight(f: number): void {
    this.uniforms.uNight.value = f;
    setLandmarkNight(f);
    if (Math.abs(f - this.night) < 0.005) return;
    this.night = f;
    this.lampHead.emissiveIntensity = 0.1 + f * 3.0;
  }

  /** Weather inputs: rain 0..1 wets surfaces (gradually), cloud 0..1 adds wind. */
  setWeather(rain: number, cloud: number): void {
    this.rainTarget = rain;
    this.windTarget = 0.25 + cloud * 0.4 + rain * 0.35;
  }

  /** Sky colours for the analytic reflections used when there is no environment map. */
  setSky(horizon: THREE.Color, zenith: THREE.Color): void {
    this.uniforms.uSkyH.value.copy(horizon);
    this.uniforms.uSkyZ.value.copy(zenith);
  }

  /** Animate water, wind and wetness. `time` in seconds. */
  update(time: number): void {
    const dt = Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    const u = this.uniforms;
    u.uTime.value = time;
    // Surfaces get wet within ~20 s of rain and dry over a couple of minutes.
    const diff = this.rainTarget - u.uWet.value;
    const rate = diff > 0 ? 0.05 : 0.008;
    u.uWet.value += Math.sign(diff) * Math.min(Math.abs(diff), rate * dt);
    u.uWind.value += (this.windTarget - u.uWind.value) * Math.min(1, dt * 0.3);
  }

  /** Jump wetness straight to the current rain (time skips, photo mode, tests). */
  settleWeather(): void {
    this.uniforms.uWet.value = this.rainTarget;
    this.uniforms.uWind.value = this.windTarget;
  }

  /**
   * A GPU rejected one of the patched shaders: switch that material to the plain three.js
   * shader so the world still draws (simpler look, but never a blank screen).
   */
  private handleShaderFailure(f: ShaderFailure): void {
    if (this.disposed) return;
    for (const p of this.patched) {
      if (!f.cacheKey.includes(p.key)) continue;
      const fallbackKey = `${p.key}-fallback`;
      if (p.m.customProgramCacheKey() === fallbackKey) continue;
      p.m.onBeforeCompile = () => {};
      p.m.customProgramCacheKey = () => fallbackKey;
      p.m.color.setHex(p.color);
      p.m.needsUpdate = true;
      Diagnostics.add(`Fallback: ${p.key}`);
    }
  }

  /** Diagnostics fallback: plain three.js shaders for every patched material. */
  fallbackAll(): void {
    for (const p of this.patched) this.handleShaderFailure({ cacheKey: p.key, log: 'manual' });
  }

  dispose(): void {
    this.disposed = true;
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.textures.dispose();
  }
}
