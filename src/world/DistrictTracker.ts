import type { DistrictData } from './ChunkTypes';

/** Point-in-polygon for [x, z] rings (even-odd over all rings). */
export function pointInRings(rings: [number, number][][], x: number, z: number): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, zi] = r[i]!;
      const [xj, zj] = r[j]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

interface Indexed extends DistrictData {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Detects which of the four districts the player is in (spec Phase 5). Boundaries come from
 * OpenStreetMap admin polygons in world.json. Emits a change once the player has been in a
 * new district for a short dwell time so walking along a border does not flicker.
 */
export class DistrictTracker {
  private readonly items: Indexed[];
  current: DistrictData | null = null;
  private candidate: DistrictData | null = null;
  private dwell = 0;
  private checkTimer = 0;
  onChange: ((d: DistrictData | null, prev: DistrictData | null) => void) | null = null;

  constructor(districts: DistrictData[]) {
    this.items = districts.map((d) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const r of d.rings)
        for (const [x, z] of r) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
        }
      return { ...d, minX, maxX, minZ, maxZ };
    });
  }

  districtAt(x: number, z: number): DistrictData | null {
    for (const d of this.items) {
      if (x < d.minX || x > d.maxX || z < d.minZ || z > d.maxZ) continue;
      if (pointInRings(d.rings, x, z)) return d;
    }
    return null;
  }

  /** Force the current district (e.g. after load/teleport) without dwell. */
  reset(x: number, z: number): void {
    this.current = this.districtAt(x, z);
    this.candidate = this.current;
    this.dwell = 0;
  }

  update(dt: number, x: number, z: number): void {
    this.checkTimer -= dt;
    if (this.checkTimer > 0) return;
    this.checkTimer = 0.5;
    const d = this.districtAt(x, z);
    // At sea or on the border strip: keep the last district.
    if (!d || d.id === this.current?.id) {
      this.candidate = null;
      this.dwell = 0;
      return;
    }
    if (d.id !== this.candidate?.id) {
      this.candidate = d;
      this.dwell = 0;
      return;
    }
    this.dwell += 0.5;
    if (this.dwell >= 1) {
      const prev = this.current;
      this.current = d;
      this.candidate = null;
      this.dwell = 0;
      this.onChange?.(d, prev);
    }
  }
}
