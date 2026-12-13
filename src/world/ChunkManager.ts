import { GameConfig } from '../config/GameConfig';

/**
 * Chunk addressing math for world streaming (spec 4.2). Milestone 1 only provides the
 * pure coordinate/ring logic, tested in isolation; actual loading lands in Phase 4.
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
