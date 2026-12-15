import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BuildingKind, LandClass } from '../../src/world/ChunkTypes';
import { buildChunk, facadeStyle, treeCoverAt, treeProbability } from '../../src/world/ChunkBuilder';
import { sampleGrid } from '../../src/world/HeightField';
import { decodeHeights, type RawChunk } from '../../src/world/ChunkTypes';

const load = (id: string): RawChunk => JSON.parse(readFileSync(`public/world/chunks/${id}.json`, 'utf8')) as RawChunk;

describe('ChunkBuilder', () => {
  it('builds the Bandar Seri Begawan spawn chunk with buildings, roads and water', () => {
    const raw = load('-1_0');
    const t0 = performance.now();
    const c = buildChunk(raw, { lod: 0, vegetation: 1, streetLamps: true });
    const ms = performance.now() - t0;
    expect(c.meshes.terrain).toBeDefined();
    expect(c.stats.buildings).toBeGreaterThan(50);
    expect(c.stats.roads).toBeGreaterThan(10);
    expect(c.meshes.water).toBeDefined();
    expect(c.prismOffsets.length).toBe(c.stats.buildings);
    for (const g of Object.values(c.meshes)) {
      if (!g) continue;
      const vc = g.position.length / 3;
      expect(g.normal.length).toBe(g.position.length);
      for (const i of g.index) expect(i).toBeLessThan(vc);
      for (const v of g.position) expect(Number.isFinite(v)).toBe(true);
      if (g.aux) expect(g.aux.length).toBe(vc * (g.auxSize ?? 1));
    }
    // splat weights per terrain vertex; facade style + seed per wall vertex; style per roof vertex
    expect(c.meshes.terrain!.auxSize).toBe(4);
    expect(c.meshes.walls!.auxSize).toBe(1);
    expect(c.meshes.roofs!.auxSize).toBe(1);
    expect(c.meshes.roofs!.uv).toBeDefined();
    const styles = new Set(Array.from(c.meshes.walls!.aux!, (a) => Math.floor(a)));
    for (const s of styles) expect(s).toBeGreaterThanOrEqual(0);
    for (const s of styles) expect(s).toBeLessThan(7);
    expect(styles.size).toBeGreaterThan(2);
    console.log('spawn chunk', c.stats, `${ms.toFixed(0)} ms`);
  });

  it('lower LODs produce fewer triangles', () => {
    const raw = load('-1_0');
    const a = buildChunk(raw, { lod: 0, vegetation: 1, streetLamps: true }).stats.triangles;
    const b = buildChunk(raw, { lod: 1, vegetation: 1, streetLamps: true }).stats.triangles;
    const c = buildChunk(raw, { lod: 2, vegetation: 1, streetLamps: true }).stats.triangles;
    expect(b).toBeLessThan(a);
    expect(c).toBeLessThan(b);
  });

  it('terrain mesh vertices lie on the sampled height field', () => {
    const raw = load('-1_0');
    const c = buildChunk(raw, { lod: 0, vegetation: 0, streetLamps: false });
    const h = decodeHeights(raw.h);
    const p = c.meshes.terrain!.position;
    const step = raw.size / (raw.hn - 1);
    for (let k = 0; k < 200; k += 7) {
      expect(sampleGrid(h, raw.hn, step, p[k * 3]!, p[k * 3 + 2]!)).toBeCloseTo(p[k * 3 + 1]!, 4);
    }
  });

  it('builds every chunk kind without throwing (sample)', () => {
    for (const id of ['-1_-1', '0_0', '1_0', '-2_0']) {
      try {
        const c = buildChunk(load(id), { lod: 0, vegetation: 1, streetLamps: true });
        expect(c.meshes.terrain).toBeDefined();
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
  });
});

describe('ChunkBuilder winding', () => {
  it('front faces agree with vertex normals for every mesh group (terrain skirts excepted)', () => {
    for (const id of ['-1_0', '0_0']) {
      const c = buildChunk(load(id), { lod: 0, vegetation: 0, streetLamps: true });
      expect(Object.keys(c.meshes)).toContain('roofs');
      for (const [key, g] of Object.entries(c.meshes)) {
        // terrain has two-sided skirts; wood/bridges use double-sided materials
        if (!g || key === 'terrain' || key === 'wood' || key === 'bridges') continue;
        let bad = 0;
        let total = 0;
        for (let t = 0; t < g.index.length; t += 3) {
          const a = g.index[t]!;
          const b = g.index[t + 1]!;
          const d = g.index[t + 2]!;
          const P = (i: number, k: number): number => g.position[i * 3 + k]!;
          const ux = P(b, 0) - P(a, 0);
          const uy = P(b, 1) - P(a, 1);
          const uz = P(b, 2) - P(a, 2);
          const vx = P(d, 0) - P(a, 0);
          const vy = P(d, 1) - P(a, 1);
          const vz = P(d, 2) - P(a, 2);
          const nx = uy * vz - uz * vy;
          const ny = uz * vx - ux * vz;
          const nz = ux * vy - uy * vx;
          if (Math.hypot(nx, ny, nz) < 1e-6) continue;
          total++;
          const dot = nx * g.normal[a * 3]! + ny * g.normal[a * 3 + 1]! + nz * g.normal[a * 3 + 2]!;
          if (dot <= 0) bad++;
        }
        // Ribbons may fold at very sharp corners; allow a tiny fraction there.
        const allowed = ['roadsMajor', 'roadsMinor', 'paths'].includes(key) ? Math.floor(total * 0.01) : 0;
        expect(bad, `${id} ${key}: ${bad}/${total} back-facing`).toBeLessThanOrEqual(allowed);
      }
    }
  });

  it('picks plausible facade styles per building kind', () => {
    expect(facadeStyle(BuildingKind.stilt, 4, 0.5)).toBe(4); // timber
    expect(facadeStyle(BuildingKind.industrial, 8, 0.5)).toBe(5); // metal cladding
    expect(facadeStyle(BuildingKind.religious, 10, 0.1)).toBe(6); // civic / arched
    expect(facadeStyle(BuildingKind.residential, 6, 0.9)).toBe(0); // plaster house
    expect(facadeStyle(BuildingKind.residential, 30, 0.9)).toBe(3); // apartment block
    expect([2, 3]).toContain(facadeStyle(BuildingKind.commercial, 40, 0.1));
  });
});

describe('WorldCover tree cover', () => {
  it('reads cells from the north-west corner, row-major', () => {
    const tc = '9' + '0'.repeat(23) + 'c' + '5'.repeat(600);
    expect(treeCoverAt(tc, 10, 10, 1000)).toEqual({ cover: 1, mangrove: false });
    expect(treeCoverAt(tc, 990, 10, 1000)).toEqual({ cover: 2 / 9, mangrove: true });
    expect(treeCoverAt(tc, 500, 500, 1000)!.cover).toBeCloseTo(5 / 9);
    expect(treeCoverAt(undefined, 0, 0, 1000)).toBeNull();
    expect(treeCoverAt('123', 0, 0, 1000)).toBeNull();
  });
  it('places trees by cover and keeps a few garden palms', () => {
    expect(treeProbability({ cover: 1, mangrove: false }, LandClass.grass)).toBeGreaterThan(0.4);
    expect(treeProbability({ cover: 0, mangrove: false }, LandClass.residential)).toBeGreaterThan(0);
    expect(treeProbability({ cover: 0, mangrove: false }, LandClass.water)).toBe(0);
  });
});
