import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GameConfig } from '../config/GameConfig';
import type { QualitySettings } from '../performance/QualityManager';
import { CollisionWorld, type AABB } from '../player/PlayerCollision';
import {
  asphaltTexture,
  facadeTexture,
  grassTexture,
  mulberry32,
  pavingTexture,
  roofTexture,
  woodTexture,
} from './ProceduralTextures';

/**
 * Milestone 1 test environment ("Kawasan Ujian"). This is NOT a representation of any real
 * Brunei location: it is a tropical sandbox to validate movement, camera collision, jumping,
 * steps, ramps, vegetation instancing and performance before Phase 3 brings real geodata.
 */
export interface Interactable {
  id: string;
  title: string;
  body: string;
  position: THREE.Vector3;
  radius: number;
}

const HALF = GameConfig.world.testAreaSize / 2;

/** Terrain height: flat playable core, canal on the east side, rolling hills at the edges. */
export function testTerrainHeight(x: number, z: number): number {
  const d = Math.max(Math.abs(x), Math.abs(z));
  let h = 0;
  if (d > 70) {
    const t = Math.min(1, (d - 70) / 45);
    h += t * t * (9 + 4 * Math.sin(x * 0.045) * Math.cos(z * 0.05));
  }
  // Canal running north-south at x ~= 48
  const cx = (x - 48) / 5;
  if (Math.abs(z) < 75) h -= 1.6 * Math.exp(-cx * cx);
  return h;
}

export const CANAL_WATER_LEVEL = -0.7;

export class TestEnvironment {
  readonly group = new THREE.Group();
  readonly collision = new CollisionWorld();
  readonly interactables: Interactable[] = [];
  readonly spawn = new THREE.Vector3(-3, 0, 22);
  private readonly disposables: { dispose(): void }[] = [];
  private readonly batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private vegetation: THREE.Group | null = null;
  private readonly palmSpots: { x: number; z: number; s: number; r: number; lean: number }[] = [];

  constructor(private readonly quality: QualitySettings) {
    this.group.name = 'TestEnvironment';
    this.collision.terrain = testTerrainHeight;
    this.collision.bound = HALF - 2;
  }

  /** Build in small async steps so the loading screen can update between them. */
  async build(progress: (p: number, label: string) => void): Promise<void> {
    const steps: [string, () => void][] = [
      ['Membina rupa bumi', () => this.buildTerrain()],
      ['Membina jalan raya', () => this.buildRoads()],
      ['Membina bangunan', () => this.buildBuildings()],
      ['Membina laluan ujian', () => this.buildObstacleCourse()],
      ['Menanam pokok kelapa', () => this.buildVegetation(this.quality.vegetationDensity)],
      ['Memasang lampu jalan', () => this.buildStreetProps()],
      ['Mengoptimumkan geometri', () => this.flushBatches()],
    ];
    for (let i = 0; i < steps.length; i++) {
      const [label, fn] = steps[i]!;
      progress(i / steps.length, label);
      await new Promise((r) => setTimeout(r, 0));
      fn();
    }
    progress(1, 'Siap');
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private std(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    return this.track(new THREE.MeshStandardMaterial(params));
  }

  /** Queue a geometry for merging into one draw call per material. */
  private batch(geo: THREE.BufferGeometry, mat: THREE.Material): void {
    let list = this.batches.get(mat);
    if (!list) {
      list = [];
      this.batches.set(mat, list);
    }
    list.push(geo);
  }

  private flushBatches(): void {
    for (const [mat, geos] of this.batches) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      this.track(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    this.batches.clear();
  }

  /**
   * World-space box: adds render geometry (with UVs scaled to metres / tile size) and an
   * AABB collider.
   */
  private box(cx: number, y0: number, cz: number, w: number, h: number, d: number, mat: THREE.Material, tile = 1, collide = true): AABB {
    const g = new THREE.BoxGeometry(w, h, d);
    scaleBoxUVs(g, w, h, d, tile);
    g.translate(cx, y0 + h / 2, cz);
    this.batch(g, mat);
    const aabb: AABB = { minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y0 + h, minZ: cz - d / 2, maxZ: cz + d / 2 };
    if (collide) this.collision.addBox(aabb);
    return aabb;
  }

  // ---------------------------------------------------------------------------
  private buildTerrain(): void {
    const size = GameConfig.world.testAreaSize;
    const seg = 120;
    const geo = this.track(new THREE.PlaneGeometry(size, size, seg, seg));
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const grass = new THREE.Color(0xffffff);
    const sand = new THREE.Color(0xd8c9a0);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = testTerrainHeight(x, z);
      pos.setY(i, h);
      uv.setXY(i, x / 4, z / 4);
      tmp.copy(grass).lerp(sand, THREE.MathUtils.clamp((-h - 0.2) / 0.8 + 0.5, 0, 1));
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const texSize = this.quality.level === 'low' ? 256 : 512;
    const mat = this.std({ map: this.track(grassTexture(texSize, this.quality.anisotropy)), vertexColors: true, roughness: 0.95 });
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    ground.name = 'Ground';
    this.group.add(ground);

    // Canal water
    const waterGeo = this.track(new THREE.PlaneGeometry(14, 150));
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(
      waterGeo,
      this.std({ color: 0x2f6f7a, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.85 }),
    );
    water.position.set(48, CANAL_WATER_LEVEL, 0);
    water.receiveShadow = true;
    water.name = 'Water';
    this.group.add(water);
  }

  private buildRoads(): void {
    const tex = this.track(asphaltTexture(256, this.quality.anisotropy));
    const asphalt = this.std({ map: tex, roughness: 0.9 });
    const paveTex = this.track(pavingTexture(256, this.quality.anisotropy));
    const paving = this.std({ map: paveTex, roughness: 0.85 });

    // Main boulevard (N-S) and cross street (E-W). Thin quads just above ground.
    const road = (cx: number, cz: number, w: number, len: number, alongZ: boolean): void => {
      const g = new THREE.PlaneGeometry(alongZ ? w : len, alongZ ? len : w);
      g.rotateX(-Math.PI / 2);
      const uvs = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uvs.count; i++) {
        const u = uvs.getX(i);
        const v = uvs.getY(i);
        if (alongZ) uvs.setXY(i, u, (v * len) / 12);
        else uvs.setXY(i, v, (u * len) / 12);
      }
      g.translate(cx, 0.02, cz);
      this.batch(g, asphalt);
    };
    road(-14, 0, 8, 140, true);
    road(4, -30, 8, 100, false);

    // Raised sidewalks along the boulevard (0.15 m kerb, within step height)
    this.box(-19.25, 0, 0, 2.5, 0.15, 140, paving, 2);
    this.box(-8.75, 0, 12, 2.5, 0.15, 76, paving, 2);
    this.box(-8.75, 0, -55, 2.5, 0.15, 30, paving, 2);
    // Plaza
    this.box(10, 0, 5, 26, 0.12, 22, paving, 2);
  }

  private buildBuildings(): void {
    const tile = 3.2;
    const facades = [
      this.std({ map: this.track(facadeTexture(256, this.quality.anisotropy, '#efe7d6', 1)), roughness: 0.8 }),
      this.std({ map: this.track(facadeTexture(256, this.quality.anisotropy, '#d9c7a8', 2)), roughness: 0.8 }),
      this.std({ map: this.track(facadeTexture(256, this.quality.anisotropy, '#c9d6d8', 3)), roughness: 0.75 }),
      this.std({ map: this.track(facadeTexture(256, this.quality.anisotropy, '#e3d1b8', 4)), roughness: 0.8 }),
    ];
    const roof = this.std({ map: this.track(roofTexture(128, this.quality.anisotropy)), roughness: 0.9 });
    const accent = this.std({ color: 0xc9a227, roughness: 0.4, metalness: 0.5 });

    const building = (cx: number, cz: number, w: number, d: number, floors: number, fi: number): void => {
      const h = floors * 3.2;
      this.box(cx, 0, cz, w, h, d, facades[fi % facades.length]!, tile);
      this.box(cx, h, cz, w + 0.4, 0.35, d + 0.4, roof, 4);
    };
    // West side of the boulevard: shophouse row
    for (let i = 0; i < 6; i++) building(-28, -50 + i * 15, 12, 12.5, 2 + ((i * 7) % 4), i);
    // North block
    building(10, -48, 20, 12, 6, 2);
    building(32, -48, 12, 12, 9, 1);
    // Gold-trim pavilion roof on the plaza (walk under it to test camera collision)
    for (const [px, pz] of [
      [2, -2],
      [18, -2],
      [2, 12],
      [18, 12],
    ] as const) {
      this.box(px, 0.12, pz, 0.7, 4, 0.7, facades[0]!, tile);
    }
    this.box(10, 4.12, 5, 18, 0.5, 16, roof, 4);
    this.box(10, 4.62, 5, 12, 1.2, 10, accent, 3, true);
  }

  private buildObstacleCourse(): void {
    const wood = this.std({ map: this.track(woodTexture(128, this.quality.anisotropy)), roughness: 0.8 });
    const concrete = this.std({ color: 0xa8a49c, roughness: 0.9 });

    // Crates of increasing height: step-up (0.4), jump (0.8, 1.0)
    this.box(-2, 0, 30, 1.6, 0.4, 1.6, wood, 1.6);
    this.box(1, 0, 30, 1.6, 0.8, 1.6, wood, 1.6);
    this.box(4, 0, 30, 1.6, 1.0, 1.6, wood, 1.6);

    // Stairs up to a platform (0.25 m risers)
    for (let i = 0; i < 8; i++) this.box(14, 0, 25 + i * 0.6, 4, 0.25 * (i + 1), 0.6, concrete, 1);
    this.box(14, 0, 31, 6, 2, 3.2, concrete, 2); // platform top 2 m (last step 2.0 m)
    // Ramp down the other side
    this.collision.addRamp({ minX: 12, maxX: 16, minZ: 32.6, maxZ: 40, y0: 0, y1: 2, dir: '-z' });
    const rampLen = Math.hypot(7.4, 2);
    const rg = new THREE.BoxGeometry(4, 0.2, rampLen);
    rg.rotateX(Math.atan2(2, 7.4));
    rg.translate(14, 1 - 0.1, 36.3);
    this.batch(rg, concrete);

    // Narrow corridor between tall walls: camera must not clip through them
    this.box(28, 0, 22, 0.5, 4, 16, concrete, 2);
    this.box(31.5, 0, 22, 0.5, 4, 16, concrete, 2);

    // Low wall to vault
    this.box(-2, 0, 40, 6, 0.9, 0.4, concrete, 2);

    // Wooden footbridge across the canal (Kampong Ayer-style boardwalk feel, generic)
    this.box(48, -0.1, 10, 16, 0.3, 3, wood, 2);
    // Handrails (collision keeps the player on the bridge)
    this.box(48, 0.2, 8.6, 16, 1, 0.12, wood, 2);
    this.box(48, 0.2, 11.4, 16, 1, 0.12, wood, 2);

    // Info kiosk (interactable)
    const kiosk = this.std({ color: 0x1f7a8c, roughness: 0.5 });
    this.box(6, 0, 18, 1.2, 2.3, 0.4, kiosk, 1);
    this.interactables.push({
      id: 'test-kiosk',
      title: 'Kawasan Ujian',
      body: 'Ini kawasan ujian untuk milestone 1. Bandar Seri Begawan sebenar akan dibina dalam Fasa 3 menggunakan data geografi yang disahkan (OpenStreetMap).',
      position: new THREE.Vector3(6, 0, 18.6),
      radius: 2.6,
    });
  }

  /** Instanced palm trees; density follows quality preset. */
  private buildVegetation(density: number): void {
    const rnd = mulberry32(99);
    if (this.palmSpots.length === 0) {
      let tries = 0;
      while (this.palmSpots.length < 140 && tries++ < 4000) {
        const x = (rnd() * 2 - 1) * (HALF - 8);
        const z = (rnd() * 2 - 1) * (HALF - 8);
        if (Math.abs(x + 14) < 7 && Math.abs(z) < 72) continue; // road
        if (Math.abs(z + 30) < 6 && x > -50 && x < 56) continue;
        if (x > -36 && x < 40 && z > -56 && z < 45) {
          // keep plaza/course mostly clear but line the boulevard
          if (!(Math.abs(x + 21.5) < 1.2 || Math.abs(x + 6.5) < 1.2)) continue;
        }
        if (Math.abs(x - 48) < 7 && Math.abs(z) < 76) continue; // canal
        this.palmSpots.push({ x, z, s: 0.8 + rnd() * 0.5, r: rnd() * Math.PI * 2, lean: (rnd() - 0.5) * 0.25 });
      }
    }
    const count = Math.max(10, Math.floor(this.palmSpots.length * density));
    const spots = this.palmSpots.slice(0, count);

    const trunkGeo = this.track(new THREE.CylinderGeometry(0.16, 0.26, 8, 7, 4));
    trunkGeo.translate(0, 4, 0);
    const trunkMat = this.std({ color: 0x7a6248, roughness: 0.95 });
    // Frond: a bent, tapered strip
    const frondGeo = this.track(createFrondGeometry());
    const frondMat = this.std({ color: 0x3f7f2e, roughness: 0.8, side: THREE.DoubleSide });
    const frondsPerTree = 9;

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
    const fronds = new THREE.InstancedMesh(frondGeo, frondMat, spots.length * frondsPerTree);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    let fi = 0;
    spots.forEach((t, i) => {
      const y = testTerrainHeight(t.x, t.z);
      e.set(t.lean, t.r, t.lean * 0.5);
      q.setFromEuler(e);
      p.set(t.x, y, t.z);
      sc.setScalar(t.s);
      m.compose(p, q, sc);
      trunks.setMatrixAt(i, m);
      // crown position follows trunk lean
      const top = new THREE.Vector3(0, 8 * t.s, 0).applyQuaternion(q).add(p);
      for (let k = 0; k < frondsPerTree; k++) {
        e.set(-0.25 - (k % 3) * 0.15, t.r + (k / frondsPerTree) * Math.PI * 2, 0, 'YXZ');
        q.setFromEuler(e);
        sc.setScalar(t.s);
        m.compose(top, q, sc);
        fronds.setMatrixAt(fi++, m);
      }
      this.collision.addBox({ minX: t.x - 0.25, maxX: t.x + 0.25, minZ: t.z - 0.25, maxZ: t.z + 0.25, minY: y - 1, maxY: y + 6 });
    });
    trunks.castShadow = fronds.castShadow = true;
    trunks.receiveShadow = true;
    trunks.computeBoundingSphere();
    fronds.computeBoundingSphere();
    this.vegetation = new THREE.Group();
    this.vegetation.name = 'Vegetation';
    this.vegetation.add(trunks, fronds);
    this.group.add(this.vegetation);
  }

  private buildStreetProps(): void {
    const metal = this.std({ color: 0x555a60, roughness: 0.5, metalness: 0.7 });
    const lamp = this.std({ color: 0xfff3c4, emissive: 0xffe9a8, emissiveIntensity: 0.6 });
    for (let z = -60; z <= 60; z += 20) {
      for (const x of [-18.5, -9.5]) {
        this.box(x, 0.15, z, 0.15, 6, 0.15, metal, 1);
        const dir = x < -14 ? 1 : -1;
        this.box(x + dir * 0.7, 6.0, z, 1.4, 0.1, 0.12, metal, 1, false);
        this.box(x + dir * 1.3, 5.85, z, 0.45, 0.12, 0.3, lamp, 1, false);
      }
    }
  }

  get drawCallEstimate(): number {
    let n = 0;
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) n++;
    });
    return n;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.group.clear();
  }
}

/** Remap BoxGeometry UVs so textures tile at `tile` metres regardless of box size. */
function scaleBoxUVs(g: THREE.BoxGeometry, w: number, h: number, d: number, tile: number): void {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z; 4 verts each.
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f]!;
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * su) / tile, (uv.getY(i) * sv) / tile);
    }
  }
}

export function createFrondGeometry(): THREE.BufferGeometry {
  const segs = 6;
  const len = 3.4;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * len;
    const y = Math.sin(t * Math.PI * 0.6) * 0.6 - t * t * 1.6; // arch then droop
    const w = 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.05));
    positions.push(-w, y, z, 0, y + 0.08, z, w, y, z);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    indices.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
