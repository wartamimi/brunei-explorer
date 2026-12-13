import type { LandmarkData } from '../world/ChunkTypes';

/**
 * Landmark discovery and exploration progress (Phase 6).
 * - A landmark is discovered when the player comes within its discovery radius.
 * - Exploration % counts distinct 1 km land chunks the player has stood in.
 */
export interface DiscoveryEvent {
  landmark: LandmarkData;
  count: number;
  total: number;
}

export function discoveryRadius(l: LandmarkData): number {
  const model = l.modelSize ? Math.hypot(l.modelSize[0], l.modelSize[1]) / 2 + 40 : 0;
  return Math.max(30, model, Math.min(260, (l.radius ?? 40) + 25));
}

export class ExplorationTracker {
  readonly discovered = new Set<string>();
  readonly visitedChunks = new Set<string>();
  private readonly verified: LandmarkData[];
  onDiscover: ((e: DiscoveryEvent) => void) | null = null;
  private timer = 0;

  constructor(
    landmarks: LandmarkData[],
    private readonly landChunkCount: number,
    private readonly chunkSize: number,
    private readonly landChunks: Set<string>,
  ) {
    this.verified = landmarks.filter((l) => l.status === 'verified' && l.x !== undefined && l.z !== undefined);
  }

  get total(): number {
    return this.verified.length;
  }

  get landmarks(): readonly LandmarkData[] {
    return this.verified;
  }

  /** 0..1 share of verified landmarks discovered. */
  get collection(): number {
    return this.total === 0 ? 0 : this.discovered.size / this.total;
  }

  /** 0..1 share of land chunks visited. */
  get exploration(): number {
    return this.landChunkCount === 0 ? 0 : Math.min(1, this.visitedChunks.size / this.landChunkCount);
  }

  load(discovered: string[], visited: string[]): void {
    const ids = new Set(this.verified.map((l) => l.id));
    for (const d of discovered) if (ids.has(d)) this.discovered.add(d);
    for (const v of visited) if (this.landChunks.has(v)) this.visitedChunks.add(v);
  }

  update(dt: number, x: number, z: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.4;
    const id = `${Math.floor(x / this.chunkSize)}_${Math.floor(z / this.chunkSize)}`;
    if (this.landChunks.has(id)) this.visitedChunks.add(id);
    for (const l of this.verified) {
      if (this.discovered.has(l.id)) continue;
      if (Math.hypot(l.x! - x, l.z! - z) <= discoveryRadius(l)) {
        this.discovered.add(l.id);
        this.onDiscover?.({ landmark: l, count: this.discovered.size, total: this.total });
      }
    }
  }
}
