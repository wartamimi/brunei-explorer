import { describe, expect, it } from 'vitest';
import { FACADE_LAYERS, GROUND_LAYERS, ROOF_LAYERS, asphalt, facadeLayer, fbm, fbm2, groundLayer, roofLayer, waterNormals, type Pixels } from '../../src/world/TextureSynth';

/** Mean absolute difference between the first and last column/row: small if the tile wraps. */
function seam(p: Pixels, axis: 'x' | 'y'): number {
  let sum = 0;
  const n = axis === 'x' ? p.height : p.width;
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 3; c++) {
      const a = axis === 'x' ? p.data[(k * p.width) * 4 + c]! : p.data[k * 4 + c]!;
      const b = axis === 'x' ? p.data[(k * p.width + p.width - 1) * 4 + c]! : p.data[((p.height - 1) * p.width + k) * 4 + c]!;
      sum += Math.abs(a - b);
    }
  }
  return sum / (n * 3);
}

/** Same statistic between two neighbouring interior columns, as a reference. */
function interior(p: Pixels): number {
  let sum = 0;
  const x = Math.floor(p.width / 2);
  for (let k = 0; k < p.height; k++) for (let c = 0; c < 3; c++) sum += Math.abs(p.data[(k * p.width + x) * 4 + c]! - p.data[(k * p.width + x + 1) * 4 + c]!);
  return sum / (p.height * 3);
}

describe('TextureSynth', () => {
  it('noise is deterministic, in range and periodic over one tile', () => {
    for (const [u, v] of [[0.1, 0.2], [0.5, 0.9], [0.77, 0.03]] as const) {
      const a = fbm(u, v, 4, 4, 1);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
      expect(fbm(u, v, 4, 4, 1)).toBe(a);
      expect(fbm(u + 1, v, 4, 4, 1)).toBeCloseTo(a, 9);
      expect(fbm(u, v + 1, 4, 4, 1)).toBeCloseTo(a, 9);
      expect(fbm2(u + 1, v + 1, 3, 7, 3, 2)).toBeCloseTo(fbm2(u, v, 3, 7, 3, 2), 9);
    }
  });

  it('ground, roof and road textures tile without visible seams', () => {
    const tiles = [
      ...Array.from({ length: GROUND_LAYERS }, (_, i) => groundLayer(i, 64)),
      ...Array.from({ length: ROOF_LAYERS }, (_, i) => roofLayer(i, 64)),
      asphalt(64, false),
    ];
    for (const t of tiles) {
      expect(t.data.length).toBe(64 * 64 * 4);
      const ref = interior(t) + 6;
      expect(seam(t, 'x')).toBeLessThan(ref * 2.5);
      expect(seam(t, 'y')).toBeLessThan(ref * 2.5);
    }
  });

  it('facade layers mark glass, trim and wall in the alpha channel', () => {
    for (let s = 0; s < FACADE_LAYERS; s++) {
      const p = facadeLayer(s, 32, 64);
      const alphas = new Set<number>();
      for (let i = 3; i < p.data.length; i += 4) alphas.add(p.data[i]!);
      // every style has glass (255); only the curtain wall may have no tinted wall (0)
      expect(alphas.has(255)).toBe(true);
      for (const a of alphas) expect([0, 128, 255]).toContain(a);
    }
  });

  it('water normals are unit-length tangent-space vectors pointing up', () => {
    const p = waterNormals(32);
    for (let i = 0; i < p.data.length; i += 4) {
      const x = p.data[i]! / 127.5 - 1;
      const y = p.data[i + 1]! / 127.5 - 1;
      const z = p.data[i + 2]! / 127.5 - 1;
      expect(z).toBeGreaterThan(0.3);
      expect(Math.hypot(x, y, z)).toBeGreaterThan(0.95);
      expect(Math.hypot(x, y, z)).toBeLessThan(1.05);
    }
  });
});
