import * as THREE from 'three';
import { GameConfig } from '../config/GameConfig';
import type { BuildOptions, BuiltChunk, GeoBuffers, MeshGroup } from './ChunkBuilder';
import type { ChunkLOD } from './ChunkTypes';
import type { BuildRequest, WorkerResponse } from './chunk.worker';
import type { WorldMaterials } from './WorldMaterials';

/**
 * Chunk addressing and world streaming (spec 4.2 / Phase 4).
 *
 * ChunkManager decides which chunks should exist at which level of detail around the
 * player, sends build jobs to a pool of Web Workers (fetch + geometry build off the main
 * thread), uploads at most one finished chunk per frame, disposes chunks that fall out of
 * range and retries failed loads with exponential backoff.
 */
export interface ChunkCoord {
  cx: number;
  cz: number;
}

export function chunkKey(c: ChunkCoord): string {
  return `${c.cx}_${c.cz}`;
}

export function worldToChunk(x: number, z: number, chunkSize: number = GameConfig.world.chunkSize): ChunkCoord {
  return { cx: Math.floor(x / chunkSize), cz: Math.floor(z / chunkSize) };
}

/** Chunks within `radius` rings of the centre chunk (radius 1 => 3x3 = active + neighbours). */
export function chunksInRadius(center: ChunkCoord, radius: number): ChunkCoord[] {
  const out: ChunkCoord[] = [];
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      out.push({ cx: center.cx + dx, cz: center.cz + dz });
    }
  }
  return out;
}

/** Distance from a point to the closest point of a chunk square (0 inside). */
export function distanceToChunk(x: number, z: number, cx: number, cz: number, size: number): number {
  const minX = cx * size;
  const minZ = cz * size;
  const dx = x < minX ? minX - x : x > minX + size ? x - minX - size : 0;
  const dz = z < minZ ? minZ - z : z > minZ + size ? z - minZ - size : 0;
  return Math.hypot(dx, dz);
}

export interface LodRadii {
  lod0: number;
  lod1: number;
  lod2: number;
}

/** Margin (m) a chunk must move past a ring before it is downgraded/unloaded. */
export const LOD_HYSTERESIS = 120;

/**
 * Desired LOD for a chunk at distance d, given the LOD it currently has (-1 = none).
 * Upgrades happen at the ring; downgrades only past ring + hysteresis to avoid thrashing.
 */
export function desiredLod(d: number, current: ChunkLOD | -1, r: LodRadii): ChunkLOD | -1 {
  const h = LOD_HYSTERESIS;
  let want: ChunkLOD | -1 = d <= r.lod0 ? 0 : d <= r.lod1 ? 1 : d <= r.lod2 ? 2 : -1;
  if (current !== -1 && (want === -1 || want > current)) {
    // keep the current (better) LOD while inside its ring + hysteresis
    const ring = current === 0 ? r.lod0 : current === 1 ? r.lod1 : r.lod2;
    if (d <= ring + h) want = current;
  }
  return want;
}

export type ChunkStatus = 'idle' | 'loading' | 'ready' | 'failed';

export interface ChunkRecord {
  id: string;
  cx: number;
  cz: number;
  flags: number;
  /** LOD currently on screen (-1 none). */
  lod: ChunkLOD | -1;
  want: ChunkLOD | -1;
  distance: number;
  pendingReq: number;
  pendingLod: ChunkLOD | -1;
  group: THREE.Group | null;
  failures: number;
  retryAt: number;
  status: ChunkStatus;
}

/** Receives physics / gameplay data when chunks attach or detach. */
export interface ChunkSink {
  attach(rec: ChunkRecord, built: BuiltChunk): void;
  detach(rec: ChunkRecord): void;
}

export interface ChunkManagerOptions {
  baseUrl: string;
  chunkSize: number;
  index: [number, number, number][];
  radii: LodRadii;
  vegetation: number;
  streetLamps: boolean;
  /** Raised pavements along town streets (off on the Low preset). */
  pavements?: boolean;
  shadows: boolean;
  workers: number;
  maxRetries?: number;
}

interface Job {
  rec: ChunkRecord;
  lod: ChunkLOD;
  reqId: number;
}

export interface InstanceModels {
  palm: THREE.BufferGeometry;
  broadleaf: THREE.BufferGeometry;
  lampPost: THREE.BufferGeometry;
  lampHead: THREE.BufferGeometry;
}

const SHADOW_CASTERS: MeshGroup[] = ['walls', 'wallsPlain', 'roofs', 'wood', 'bridges'];

export class ChunkManager {
  readonly root = new THREE.Group();
  readonly records = new Map<string, ChunkRecord>();
  private readonly workers: Worker[] = [];
  private readonly busy: number[] = [];
  private readonly jobs = new Map<number, Job>();
  private readonly ready: { job: Job; built: BuiltChunk }[] = [];
  private nextReq = 1;
  private lastX = NaN;
  private lastZ = NaN;
  private timer = 0;
  private inline = false;
  /** Total chunk loads that ended in an error (for debug/tests). */
  errors = 0;
  loadedCount = 0;
  lastBuildMs = 0;
  onError: ((rec: ChunkRecord, message: string, final: boolean) => void) | null = null;
  /** Rewrites a chunk URL (used by tests to simulate failures). */
  urlFor: (cx: number, cz: number) => string;

  constructor(
    private readonly opts: ChunkManagerOptions,
    private readonly materials: WorldMaterials,
    private readonly models: InstanceModels,
    private readonly sink: ChunkSink,
  ) {
    this.root.name = 'Chunks';
    for (const [cx, cz, flags] of opts.index) {
      const id = `${cx}_${cz}`;
      this.records.set(id, {
        id,
        cx,
        cz,
        flags,
        lod: -1,
        want: -1,
        distance: Infinity,
        pendingReq: 0,
        pendingLod: -1,
        group: null,
        failures: 0,
        retryAt: 0,
        status: 'idle',
      });
    }
    this.urlFor = (cx, cz) => new URL(`${opts.baseUrl}chunks/${cx}_${cz}.json`, document.baseURI).href;
    try {
      for (let i = 0; i < Math.max(1, opts.workers); i++) {
        const w = new Worker(new URL('./chunk.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<WorkerResponse>) => this.onWorkerMessage(i, e.data);
        w.onerror = (e) => console.error('[ChunkManager] worker error', e.message);
        this.workers.push(w);
        this.busy.push(0);
      }
    } catch (err) {
      console.warn('[ChunkManager] Web Workers unavailable, building on the main thread', err);
      this.inline = true;
    }
  }

  get pendingCount(): number {
    return this.jobs.size + this.ready.length;
  }

  setRadii(r: LodRadii): void {
    this.opts.radii = r;
    this.lastX = NaN;
  }

  setPavements(on: boolean): void {
    this.opts.pavements = on;
  }

  setVegetation(v: number): void {
    this.opts.vegetation = v;
  }

  /** Is the chunk containing (x, z) loaded at LOD 0 (or absent from the index = open sea)? */
  isAreaReady(x: number, z: number): boolean {
    const s = this.opts.chunkSize;
    const rec = this.records.get(`${Math.floor(x / s)}_${Math.floor(z / s)}`);
    return !rec || rec.lod === 0 || rec.status === 'failed';
  }

  /** Progress (0..1) of chunks wanted at any LOD around the player. */
  progress(): number {
    let want = 0;
    let have = 0;
    for (const r of this.records.values()) {
      if (r.want === -1) continue;
      want++;
      if (r.lod !== -1 || r.status === 'failed') have++;
    }
    return want === 0 ? 1 : have / want;
  }

  update(dt: number, x: number, z: number, now: number): void {
    this.timer -= dt;
    const moved = !(Math.abs(x - this.lastX) < 15 && Math.abs(z - this.lastZ) < 15);
    if (moved || this.timer <= 0) {
      this.timer = 0.5;
      this.lastX = x;
      this.lastZ = z;
      this.plan(x, z, now);
    }
    // Upload at most one finished chunk per frame to avoid hitches.
    const next = this.ready.shift();
    if (next) this.attach(next.job, next.built);
  }

  private plan(x: number, z: number, now: number): void {
    const s = this.opts.chunkSize;
    const r = this.opts.radii;
    const reach = r.lod2 + LOD_HYSTERESIS + s;
    const minCx = Math.floor((x - reach) / s);
    const maxCx = Math.floor((x + reach) / s);
    const minCz = Math.floor((z - reach) / s);
    const maxCz = Math.floor((z + reach) / s);
    const todo: ChunkRecord[] = [];
    // Unload anything outside the window or ring.
    for (const rec of this.records.values()) {
      if (rec.lod === -1 && rec.pendingReq === 0) continue;
      if (rec.cx < minCx || rec.cx > maxCx || rec.cz < minCz || rec.cz > maxCz) {
        rec.want = -1;
        this.unload(rec);
      }
    }
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const rec = this.records.get(`${cx}_${cz}`);
        if (!rec) continue;
        rec.distance = distanceToChunk(x, z, cx, cz, s);
        rec.want = desiredLod(rec.distance, rec.lod, r);
        if (rec.want === -1) {
          this.unload(rec);
          continue;
        }
        if (rec.status === 'failed' && now < rec.retryAt) continue;
        if (rec.want !== rec.lod && rec.pendingLod !== rec.want) todo.push(rec);
      }
    }
    todo.sort((a, b) => a.distance - b.distance || (a.want as number) - (b.want as number));
    const maxInFlight = Math.max(3, this.workers.length * 3);
    for (const rec of todo) {
      if (this.jobs.size >= maxInFlight) break;
      this.request(rec, rec.want as ChunkLOD);
    }
  }

  private request(rec: ChunkRecord, lod: ChunkLOD): void {
    const reqId = this.nextReq++;
    if (rec.pendingReq) this.jobs.delete(rec.pendingReq);
    rec.pendingReq = reqId;
    rec.pendingLod = lod;
    if (rec.status !== 'ready') rec.status = 'loading';
    const job: Job = { rec, lod, reqId };
    this.jobs.set(reqId, job);
    const opts: BuildOptions = { lod, vegetation: this.opts.vegetation, streetLamps: this.opts.streetLamps, pavements: this.opts.pavements ?? true };
    const msg: BuildRequest = { type: 'build', reqId, url: this.urlFor(rec.cx, rec.cz), cx: rec.cx, cz: rec.cz, opts };
    if (this.inline) {
      void this.buildInline(msg);
      return;
    }
    let wi = 0;
    for (let i = 1; i < this.workers.length; i++) if (this.busy[i]! < this.busy[wi]!) wi = i;
    this.busy[wi]!++;
    (job as Job & { worker?: number }).worker = wi;
    this.workers[wi]!.postMessage(msg);
  }

  private async buildInline(msg: BuildRequest): Promise<void> {
    try {
      const { buildChunk } = await import('./ChunkBuilder');
      const res = await fetch(msg.url);
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
      const t0 = performance.now();
      const chunk = buildChunk(await res.json(), msg.opts);
      this.onWorkerMessage(-1, { type: 'built', reqId: msg.reqId, chunk, fetchMs: 0, buildMs: performance.now() - t0 });
    } catch (err) {
      this.onWorkerMessage(-1, { type: 'error', reqId: msg.reqId, message: String(err), status: 0 });
    }
  }

  private onWorkerMessage(worker: number, m: WorkerResponse): void {
    if (worker >= 0) this.busy[worker] = Math.max(0, this.busy[worker]! - 1);
    const job = this.jobs.get(m.reqId);
    this.jobs.delete(m.reqId);
    if (!job || job.rec.pendingReq !== m.reqId) return; // superseded or unloaded
    const rec = job.rec;
    if (m.type === 'error') {
      rec.pendingReq = 0;
      rec.pendingLod = -1;
      rec.failures++;
      this.errors++;
      const max = this.opts.maxRetries ?? 5;
      const final = rec.failures >= max;
      rec.retryAt = performance.now() + (final ? 60_000 : 1000 * 2 ** (rec.failures - 1));
      if (rec.lod === -1) rec.status = 'failed';
      console.warn(`[ChunkManager] ${rec.id} failed (${rec.failures}/${max}): ${m.message}`);
      this.onError?.(rec, m.message, final);
      return;
    }
    this.lastBuildMs = m.buildMs;
    this.ready.push({ job, built: m.chunk });
  }

  private attach(job: Job, built: BuiltChunk): void {
    const rec = job.rec;
    if (rec.pendingReq !== job.reqId) return;
    rec.pendingReq = 0;
    rec.pendingLod = -1;
    if (rec.want === -1) return;
    const group = this.buildGroup(built);
    if (rec.group) {
      this.sink.detach(rec);
      this.disposeGroup(rec.group);
    }
    rec.group = group;
    rec.lod = job.lod;
    rec.status = 'ready';
    rec.failures = 0;
    this.root.add(group);
    this.sink.attach(rec, built);
    this.loadedCount++;
  }

  private unload(rec: ChunkRecord): void {
    if (rec.pendingReq) {
      this.jobs.delete(rec.pendingReq);
      rec.pendingReq = 0;
      rec.pendingLod = -1;
    }
    if (rec.group) {
      this.sink.detach(rec);
      this.disposeGroup(rec.group);
      rec.group = null;
    }
    rec.lod = -1;
    if (rec.status !== 'failed') rec.status = 'idle';
  }

  private buildGroup(c: BuiltChunk): THREE.Group {
    const g = new THREE.Group();
    g.name = `chunk_${c.cx}_${c.cz}_lod${c.lod}`;
    g.position.set(c.cx * c.size, 0, c.cz * c.size);
    const shadows = this.opts.shadows && c.lod === 0;
    for (const [key, buf] of Object.entries(c.meshes) as [MeshGroup, GeoBuffers | undefined][]) {
      if (!buf) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(buf.position, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(buf.normal, 3));
      if (buf.uv) geo.setAttribute('uv', new THREE.BufferAttribute(buf.uv, 2));
      if (buf.color) geo.setAttribute('color', new THREE.BufferAttribute(buf.color, 3));
      if (buf.aux) geo.setAttribute('aux', new THREE.BufferAttribute(buf.aux, buf.auxSize ?? 1));
      geo.setIndex(new THREE.BufferAttribute(buf.index, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, this.materials.byGroup[key]);
      mesh.name = key;
      mesh.castShadow = shadows && SHADOW_CASTERS.includes(key);
      mesh.receiveShadow = this.opts.shadows && c.lod === 0;
      mesh.matrixAutoUpdate = false;
      g.add(mesh);
    }
    const tmp = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const addTrees = (data: Float32Array, geo: THREE.BufferGeometry, name: string): void => {
      const n = data.length / 5;
      if (n === 0) return;
      const im = new THREE.InstancedMesh(geo, this.materials.tree, n);
      for (let i = 0; i < n; i++) {
        p.set(data[i * 5]!, data[i * 5 + 1]!, data[i * 5 + 2]!);
        q.setFromAxisAngle(up, data[i * 5 + 4]!);
        sc.setScalar(data[i * 5 + 3]!);
        im.setMatrixAt(i, tmp.compose(p, q, sc));
      }
      im.name = name;
      im.castShadow = shadows;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      g.add(im);
    };
    addTrees(c.palms, this.models.palm, 'palms');
    addTrees(c.broadleaf, this.models.broadleaf, 'broadleaf');
    const nl = c.lamps.length / 4;
    if (nl > 0) {
      const post = new THREE.InstancedMesh(this.models.lampPost, this.materials.lampPost, nl);
      const head = new THREE.InstancedMesh(this.models.lampHead, this.materials.lampHead, nl);
      sc.setScalar(1);
      for (let i = 0; i < nl; i++) {
        p.set(c.lamps[i * 4]!, c.lamps[i * 4 + 1]!, c.lamps[i * 4 + 2]!);
        q.setFromAxisAngle(up, c.lamps[i * 4 + 3]!);
        tmp.compose(p, q, sc);
        post.setMatrixAt(i, tmp);
        head.setMatrixAt(i, tmp);
      }
      post.name = 'lampPosts';
      head.name = 'lampHeads';
      post.computeBoundingSphere();
      head.computeBoundingSphere();
      post.matrixAutoUpdate = head.matrixAutoUpdate = false;
      g.add(post, head);
    }
    g.updateMatrixWorld(true);
    g.matrixAutoUpdate = false;
    return g;
  }

  private disposeGroup(g: THREE.Group): void {
    this.root.remove(g);
    g.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      else if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }

  /** Drop everything and rebuild (quality change). */
  reset(): void {
    for (const rec of this.records.values()) {
      rec.failures = 0;
      rec.status = 'idle';
      this.unload(rec);
    }
    this.ready.length = 0;
    this.lastX = NaN;
  }

  dispose(): void {
    this.reset();
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
  }
}
