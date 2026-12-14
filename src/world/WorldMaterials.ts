import * as THREE from 'three';
import type { QualitySettings } from '../performance/QualityManager';
import type { MeshGroup } from './ChunkBuilder';
import {
  asphaltTexture,
  concreteTexture,
  groundDetailTexture,
  neutralFacadeTexture,
  pavingTexture,
  plainAsphaltTexture,
  waterNormalTexture,
  windowGlowTexture,
  woodTexture,
} from './ProceduralTextures';

/**
 * Shared materials for every streamed chunk (one material per mesh group keeps draw calls
 * and shader programs low). Textures are procedural: no third-party image assets.
 */
export class WorldMaterials {
  readonly byGroup: Record<MeshGroup, THREE.Material>;
  readonly tree: THREE.MeshStandardMaterial;
  readonly lampPost: THREE.MeshStandardMaterial;
  readonly lampHead: THREE.MeshStandardMaterial;
  readonly ocean: THREE.MeshStandardMaterial;
  private readonly water: THREE.MeshStandardMaterial;
  private readonly walls: THREE.MeshStandardMaterial;
  private readonly waterNormal: THREE.Texture;
  private readonly disposables: { dispose(): void }[] = [];
  private night = 0;

  constructor(q: QualitySettings) {
    const a = q.anisotropy;
    const tex = <T extends THREE.Texture>(t: T): T => {
      this.disposables.push(t);
      return t;
    };
    const facade = tex(neutralFacadeTexture(128, a));
    const glow = tex(windowGlowTexture(256));
    glow.repeat.set(1 / 8, 1 / 8);
    const plain = tex(concreteTexture(128, a, '#e6e3dc', 63));
    const ground = tex(groundDetailTexture(256, a));
    const major = tex(asphaltTexture(256, a));
    const minor = tex(plainAsphaltTexture(128, a));
    const paving = tex(pavingTexture(128, a));
    const concrete = tex(concreteTexture(128, a, '#b9b6ae', 67));
    const wood = tex(woodTexture(128, a));
    this.waterNormal = tex(waterNormalTexture(128));
    this.waterNormal.repeat.set(0.05, 0.05);

    const std = (p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial(p);
      this.disposables.push(m);
      return m;
    };
    this.walls = std({ vertexColors: true, map: facade, roughness: 0.85, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0 });
    this.water = std({ color: 0x3b5d55, roughness: 0.12, metalness: 0.05, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.35, 0.35) });
    this.ocean = std({
      color: 0x2c5a68,
      roughness: 0.14,
      metalness: 0.05,
      normalMap: this.waterNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 8,
    });
    this.byGroup = {
      terrain: std({ vertexColors: true, map: ground, roughness: 0.96 }),
      walls: this.walls,
      wallsPlain: std({ vertexColors: true, map: plain, roughness: 0.9 }),
      roofs: std({ vertexColors: true, roughness: 0.78, flatShading: false }),
      roadsMajor: std({ map: major, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
      roadsMinor: std({ map: minor, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
      paths: std({ map: paving, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
      bridges: std({ map: concrete, roughness: 0.85, side: THREE.DoubleSide }),
      wood: std({ map: wood, roughness: 0.9, side: THREE.DoubleSide }),
      water: this.water,
    };
    this.tree = std({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    this.lampPost = std({ color: 0x5a5f66, roughness: 0.5, metalness: 0.6 });
    this.lampHead = std({ color: 0xf6efd8, emissive: 0xffd58a, emissiveIntensity: 0.1 });
  }

  /** 0 = day, 1 = night. Drives lit windows and street lamps. */
  setNight(f: number): void {
    if (Math.abs(f - this.night) < 0.005) return;
    this.night = f;
    this.walls.emissiveIntensity = f * 0.9;
    this.lampHead.emissiveIntensity = 0.1 + f * 3.0;
  }

  /** Animate water ripples. */
  update(time: number): void {
    this.waterNormal.offset.set(time * 0.004, time * 0.0025);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
