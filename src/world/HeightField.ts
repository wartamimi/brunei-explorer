/**
 * Terrain height sampling that matches the triangulation used for terrain meshes exactly
 * (cell split along the v10-v01 diagonal), so the player stands precisely on the surface.
 */
export function sampleGrid(heights: ArrayLike<number>, n: number, step: number, lx: number, lz: number): number {
  const fx = lx / step;
  const fz = lz / step;
  let i = Math.floor(fx);
  let j = Math.floor(fz);
  if (i < 0) i = 0;
  if (j < 0) j = 0;
  if (i > n - 2) i = n - 2;
  if (j > n - 2) j = n - 2;
  const tx = Math.min(1, Math.max(0, fx - i));
  const tz = Math.min(1, Math.max(0, fz - j));
  const h00 = heights[j * n + i]!;
  const h10 = heights[j * n + i + 1]!;
  const h01 = heights[(j + 1) * n + i]!;
  const h11 = heights[(j + 1) * n + i + 1]!;
  if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
  return h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
}

interface ChunkHeights {
  heights: Float32Array;
  n: number;
  step: number;
  ox: number;
  oz: number;
}

/** Height lookup across all loaded chunks. */
export class HeightField {
  private readonly chunks = new Map<number, ChunkHeights>();
  /** Height returned where no chunk is loaded (open sea floor). */
  fallback = -3;

  constructor(readonly chunkSize: number) {}

  private key(cx: number, cz: number): number {
    return cx * 100003 + cz;
  }

  set(cx: number, cz: number, heights: Float32Array, n: number): void {
    this.chunks.set(this.key(cx, cz), { heights, n, step: this.chunkSize / (n - 1), ox: cx * this.chunkSize, oz: cz * this.chunkSize });
  }

  delete(cx: number, cz: number): void {
    this.chunks.delete(this.key(cx, cz));
  }

  has(cx: number, cz: number): boolean {
    return this.chunks.has(this.key(cx, cz));
  }

  heightAt = (x: number, z: number): number => {
    const cx = Math.floor(x / this.chunkSize);
    const cz = Math.floor(z / this.chunkSize);
    const c = this.chunks.get(this.key(cx, cz));
    if (!c) return this.fallback;
    return sampleGrid(c.heights, c.n, c.step, x - c.ox, z - c.oz);
  };
}
