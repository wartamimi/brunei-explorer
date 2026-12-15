import * as THREE from 'three';
import type { QualitySettings } from '../performance/QualityManager';
import { CollisionWorld, makeDeck, makePrism, pointInPoly, SpatialGrid } from '../player/PlayerCollision';
import type { BuiltChunk } from './ChunkBuilder';
import { ChunkManager, type ChunkRecord, type ChunkSink, type LodRadii } from './ChunkManager';
import type { LandmarkData, OverviewData, WorldMeta } from './ChunkTypes';
import { HeightField } from './HeightField';
import { SatelliteLayer } from './SatelliteLayer';
import { buildLandmarkModel } from './LandmarkModels';
import type { Interactable } from './TestEnvironment';
import { createBroadleafGeometry, createLampGeometries, createPalmGeometry } from './VegetationModels';
import { WorldMaterials } from './WorldMaterials';

interface WaterPoly {
  poly: Float64Array;
  level: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  owner: string;
  stamp: number;
}

/** Walkable polylines (footways, small roads, boardwalks) near the player, for NPCs. */
export interface WalkPath {
  owner: string;
  points: Float32Array; // x, y, z triples
}

export function lodRadiiFor(q: QualitySettings): LodRadii {
  return { lod0: q.lod0Radius, lod1: q.lod1Radius, lod2: q.lod2Radius };
}

async function fetchJson<T>(url: string, attempts = 3): Promise<T> {
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return (await res.json()) as T;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * The real Brunei world (Phases 3-5): metadata, height field, collision, chunk streaming,
 * ocean, landmark models and the gameplay-facing queries (district, water, walk paths).
 */
export class WorldManager implements ChunkSink {
  readonly group = new THREE.Group();
  readonly collision = new CollisionWorld();
  readonly interactables: Interactable[] = [];
  readonly walkPaths = new Map<string, WalkPath>();
  meta!: WorldMeta;
  overview: OverviewData | null = null;
  heights!: HeightField;
  chunks!: ChunkManager;
  materials!: WorldMaterials;
  satellite: SatelliteLayer | null = null;
  private readonly water = new SpatialGrid<WaterPoly>(50);
  private ocean: THREE.Mesh | null = null;
  private readonly landmarkObjects: { obj: THREE.Object3D; x: number; z: number }[] = [];
  private models: { dispose(): void }[] = [];
  private time = 0;
  /** Bumped every time walkable paths change, so NPCs know to refresh. */
  pathsVersion = 0;

  constructor(
    private quality: QualitySettings,
    readonly baseUrl = 'world/',
  ) {
    this.group.name = 'World';
  }

  get spawn(): THREE.Vector3 {
    const s = this.meta.spawn;
    return new THREE.Vector3(s.x, 0, s.z);
  }

  async load(progress: (p: number, label: string) => void): Promise<void> {
    progress(0, 'Memuatkan data dunia Brunei');
    this.meta = await fetchJson<WorldMeta>(new URL(`${this.baseUrl}metadata/world.json`, document.baseURI).href);
    progress(0.3, 'Memuatkan peta keseluruhan');
    try {
      this.overview = await fetchJson<OverviewData>(new URL(`${this.baseUrl}metadata/overview.json`, document.baseURI).href);
    } catch (e) {
      console.warn('[World] overview unavailable; map will show landmarks only', e);
    }
    progress(0.5, 'Menyediakan bahan dan tekstur');
    this.heights = new HeightField(this.meta.chunkSize);
    this.collision.terrain = this.heights.heightAt;
    this.collision.waterLevel = this.waterLevelAt;
    this.materials = new WorldMaterials(this.quality);
    const sat = this.meta.satellite;
    // ?sat=0 turns the satellite colour off (comparison / troubleshooting).
    if (sat && new URLSearchParams(location.search).get('sat') !== '0') {
      const flagged = new Set<string>();
      for (const [cx, cz, f] of this.meta.chunks) if (f & sat.flag) flagged.add(`${cx}_${cz}`);
      this.satellite = new SatelliteLayer(`${this.baseUrl}${sat.path}`, sat.tile, this.meta.chunkSize, (cx, cz) => flagged.has(`${cx}_${cz}`), this.quality.anisotropy);
      this.materials.setSatellite(this.satellite.texture, this.satellite.uvScale);
    }
    const palm = createPalmGeometry();
    const broadleaf = createBroadleafGeometry(this.quality.level === 'high' ? 1 : 0);
    const lamp = createLampGeometries();
    this.models = [palm, broadleaf, lamp.post, lamp.head];
    const cores = navigator.hardwareConcurrency || 4;
    this.chunks = new ChunkManager(
      {
        baseUrl: this.baseUrl,
        chunkSize: this.meta.chunkSize,
        index: this.meta.chunks,
        radii: lodRadiiFor(this.quality),
        vegetation: this.quality.vegetationDensity,
        streetLamps: true,
        pavements: this.quality.level !== 'low',
        shadows: this.quality.shadows,
        workers: cores >= 6 ? 2 : 1,
      },
      this.materials,
      { palm, broadleaf, lampPost: lamp.post, lampHead: lamp.head },
      this,
    );
    this.group.add(this.chunks.root);
    this.buildOcean();
    progress(0.7, 'Membina mercu tanda');
    this.buildLandmarks();
    progress(1, 'Data dunia sedia');
  }

  /** Landmarks that carry verified coordinates. */
  get landmarks(): LandmarkData[] {
    return this.meta.landmarks.filter((l) => l.status === 'verified' && l.x !== undefined && l.z !== undefined);
  }

  private buildOcean(): void {
    const geo = new THREE.PlaneGeometry(8000, 8000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 400, uv.getY(i) * 400);
    this.ocean = new THREE.Mesh(geo, this.materials.ocean);
    this.ocean.name = 'Ocean';
    this.ocean.receiveShadow = false;
    this.ocean.position.y = 0;
    this.group.add(this.ocean);
  }

  private buildLandmarks(): void {
    for (const l of this.landmarks) {
      const m = buildLandmarkModel(l);
      if (m) {
        this.group.add(m.object);
        this.landmarkObjects.push({ obj: m.object, x: l.x!, z: l.z! });
        if (l.footprint && l.footprint.length >= 3) {
          const flat = l.footprint.flat();
          this.collision.prisms.add(makePrism(flat, (l.y ?? 0) - 5, (l.y ?? 0) + m.solidHeight, `landmark:${l.id}`));
        }
      }
      this.interactables.push({
        id: l.id,
        title: l.name,
        body: `${l.description}\n\nSumber lokasi: ${l.source ?? 'tidak disahkan'}`,
        position: new THREE.Vector3(l.x, l.y ?? 0, l.z),
        radius: Math.max(14, Math.min(60, (l.radius ?? 30) * 0.8)),
      });
    }
  }

  // --------------------------------------------------------------------- ChunkSink
  /** The satellite layer uploads with the renderer (copyTextureToTexture). */
  setRenderer(r: THREE.WebGLRenderer): void {
    this.satellite?.setRenderer(r);
  }

  attach(rec: ChunkRecord, c: BuiltChunk): void {
    this.heights.set(c.cx, c.cz, c.heights, c.hn);
    this.satellite?.want(c.cx, c.cz);
    if (c.lod !== 0) return;
    const owner = rec.id;
    for (let i = 0; i < c.prismOffsets.length; i++) {
      const s = c.prismOffsets[i]!;
      const e = i + 1 < c.prismOffsets.length ? c.prismOffsets[i + 1]! : c.prismCoords.length;
      this.collision.prisms.add(makePrism(c.prismCoords.subarray(s, e), c.prismMinY[i]!, c.prismMaxY[i]!, owner));
    }
    for (let i = 0; i < c.decks.length; i += 7) {
      const d = c.decks;
      this.collision.decks.add(makeDeck(d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!, d[i + 4]!, d[i + 5]!, d[i + 6]!, owner));
    }
    for (let i = 0; i < c.waterOffsets.length; i++) {
      const s = c.waterOffsets[i]!;
      const e = i + 1 < c.waterOffsets.length ? c.waterOffsets[i + 1]! : c.waterCoords.length;
      const p = makePrism(c.waterCoords.subarray(s, e), 0, 0, owner);
      this.water.add({ poly: p.poly, level: c.waterLevels[i]!, minX: p.minX, maxX: p.maxX, minZ: p.minZ, maxZ: p.maxZ, owner, stamp: 0 });
    }
    for (let i = 0; i < c.pathOffsets.length; i++) {
      const s = c.pathOffsets[i]!;
      const e = i + 1 < c.pathOffsets.length ? c.pathOffsets[i + 1]! : c.pathCoords.length;
      if (e - s >= 6) this.walkPaths.set(`${owner}#${i}`, { owner, points: c.pathCoords.slice(s, e) });
    }
    this.pathsVersion++;
  }

  detach(rec: ChunkRecord): void {
    const owner = rec.id;
    this.collision.prisms.removeOwner(owner);
    this.collision.decks.removeOwner(owner);
    this.water.removeOwner(owner);
    for (const k of this.walkPaths.keys()) if (k.startsWith(`${owner}#`)) this.walkPaths.delete(k);
    this.pathsVersion++;
    // Heights stay valid for the chunk's data regardless of LOD; drop them only on unload.
    if (rec.want === -1) {
      this.heights.delete(rec.cx, rec.cz);
      this.satellite?.drop(rec.cx, rec.cz);
    }
  }

  // --------------------------------------------------------------------- queries
  private wq = { x: 0, z: 0, level: -Infinity };
  private readonly visitWater = (w: WaterPoly): void => {
    if (w.level > this.wq.level && pointInPoly(w.poly, this.wq.x, this.wq.z)) this.wq.level = w.level;
  };

  /** Water surface at (x, z): river/lake polygons, else sea level where terrain is below 0. */
  waterLevelAt = (x: number, z: number): number => {
    this.wq.x = x;
    this.wq.z = z;
    this.wq.level = -Infinity;
    this.water.query(x, z, x, z, this.visitWater);
    if (this.wq.level !== -Infinity) return this.wq.level;
    return this.heights.heightAt(x, z) < -0.05 ? 0 : -Infinity;
  };

  /**
   * A safe place to stand near (lx, lz): on land or a boardwalk/bridge, above the water,
   * not inside a building. Searches rings outward from `minR`. Requires LOD 0 around it.
   */
  findArrivalPoint(lx: number, lz: number, minR: number): { x: number; y: number; z: number } {
    const c = this.collision;
    for (let r = minR; r <= minR + 260; r += 8) {
      const steps = Math.max(12, Math.round((2 * Math.PI * r) / 10));
      for (let i = 0; i < steps; i++) {
        // start toward the south-east and alternate sides so results are stable
        const a = Math.PI * 0.25 + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * ((2 * Math.PI) / steps);
        const x = lx + Math.cos(a) * r;
        const z = lz + Math.sin(a) * r;
        const y = c.groundHeight(x, z, 10_000);
        const w = this.waterLevelAt(x, z);
        if (w !== -Infinity && y < w + 0.2) continue;
        if (c.blockedByPrism(x, z, y + 0.1, y + 1.8, 1.0)) continue;
        return { x, y, z };
      }
    }
    return { x: lx + minR, y: c.groundHeight(lx + minR, lz, 10_000), z: lz };
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.chunks.setRadii(lodRadiiFor(q));
    this.chunks.setVegetation(q.vegetationDensity);
    this.chunks.setPavements(q.level !== 'low');
  }

  update(dt: number, x: number, z: number): void {
    this.time += dt;
    this.chunks.update(dt, x, z, performance.now());
    this.satellite?.update();
    this.materials.update(this.time);
    if (this.ocean) this.ocean.position.set(Math.round(x / 100) * 100, 0, Math.round(z / 100) * 100);
    const far = this.quality.lod2Radius + 400;
    for (const l of this.landmarkObjects) l.obj.visible = Math.hypot(l.x - x, l.z - z) < far;
  }

  dispose(): void {
    this.chunks?.dispose();
    this.satellite?.dispose();
    this.materials?.dispose();
    for (const m of this.models) m.dispose();
    this.ocean?.geometry.dispose();
    this.group.clear();
  }
}
