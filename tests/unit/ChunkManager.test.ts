import { describe, expect, it } from 'vitest';
import { chunkKey, chunksInRadius, worldToChunk } from '../../src/world/ChunkManager';

describe('chunk addressing', () => {
  it('maps world positions to chunk coords with floor semantics', () => {
    expect(worldToChunk(0, 0, 500)).toEqual({ cx: 0, cz: 0 });
    expect(worldToChunk(499.9, 499.9, 500)).toEqual({ cx: 0, cz: 0 });
    expect(worldToChunk(500, -0.1, 500)).toEqual({ cx: 1, cz: -1 });
    expect(worldToChunk(-1200, 1200, 500)).toEqual({ cx: -3, cz: 2 });
  });

  it('respects a configurable chunk size', () => {
    expect(worldToChunk(300, 300, 250)).toEqual({ cx: 1, cz: 1 });
  });

  it('returns (2r+1)^2 unique chunks around a centre', () => {
    const ring = chunksInRadius({ cx: 3, cz: -2 }, 1);
    expect(ring).toHaveLength(9);
    expect(new Set(ring.map(chunkKey)).size).toBe(9);
    expect(ring.map(chunkKey)).toContain('3_-2');
  });
});
