/// <reference lib="webworker" />
import { buildChunk, type BuildOptions, type BuiltChunk } from './ChunkBuilder';
import type { RawChunk } from './ChunkTypes';

/**
 * Chunk worker: fetches raw chunk JSON and builds geometry off the main thread.
 * Keeps a small LRU of parsed raw chunks so LOD changes do not refetch.
 */
export interface BuildRequest {
  type: 'build';
  reqId: number;
  url: string;
  cx: number;
  cz: number;
  opts: BuildOptions;
}

export type WorkerResponse =
  | { type: 'built'; reqId: number; chunk: BuiltChunk; fetchMs: number; buildMs: number }
  | { type: 'error'; reqId: number; message: string; status: number };

const cache = new Map<string, RawChunk>();
const CACHE_MAX = 40;

async function getRaw(url: string): Promise<{ raw: RawChunk; ms: number }> {
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url);
    cache.set(url, hit);
    return { raw: hit, ms: 0 };
  }
  const t0 = performance.now();
  const res = await fetch(url);
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${url}`), { status: res.status });
  const raw = (await res.json()) as RawChunk;
  cache.set(url, raw);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return { raw, ms: performance.now() - t0 };
}

function transferables(c: BuiltChunk): Transferable[] {
  const out: Transferable[] = [
    c.heights.buffer,
    c.palms.buffer,
    c.broadleaf.buffer,
    c.lamps.buffer,
    c.prismCoords.buffer,
    c.prismOffsets.buffer,
    c.prismMinY.buffer,
    c.prismMaxY.buffer,
    c.decks.buffer,
    c.waterCoords.buffer,
    c.waterOffsets.buffer,
    c.waterLevels.buffer,
    c.pathCoords.buffer,
    c.pathOffsets.buffer,
  ];
  for (const g of Object.values(c.meshes)) {
    if (!g) continue;
    out.push(g.position.buffer, g.normal.buffer, g.index.buffer);
    if (g.uv) out.push(g.uv.buffer);
    if (g.color) out.push(g.color.buffer);
    if (g.aux) out.push(g.aux.buffer);
  }
  return out;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (e: MessageEvent<BuildRequest>) => {
  const m = e.data;
  if (m.type !== 'build') return;
  try {
    const { raw, ms } = await getRaw(m.url);
    if (raw.cx !== m.cx || raw.cz !== m.cz) throw new Error(`chunk mismatch ${raw.cx}_${raw.cz}`);
    const t0 = performance.now();
    const chunk = buildChunk(raw, m.opts);
    const msg: WorkerResponse = { type: 'built', reqId: m.reqId, chunk, fetchMs: ms, buildMs: performance.now() - t0 };
    scope.postMessage(msg, transferables(chunk));
  } catch (err) {
    const msg: WorkerResponse = {
      type: 'error',
      reqId: m.reqId,
      message: err instanceof Error ? err.message : String(err),
      status: (err as { status?: number }).status ?? 0,
    };
    scope.postMessage(msg);
  }
};
