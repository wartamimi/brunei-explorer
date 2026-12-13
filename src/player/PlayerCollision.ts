/**
 * Lightweight custom collision world for the character controller (spec 14: custom
 * controller first; evaluate Rapier later after mobile profiling).
 *
 * Shapes:
 *  - terrain: analytic height function h(x, z)
 *  - boxes: axis-aligned solid boxes (buildings, walls, crates, steps)
 *  - ramps: axis-aligned walkable slopes (contribute ground height only)
 *
 * The player is a vertical cylinder (radius r, height h) standing on its feet position.
 * All math is allocation-free so it can run every frame on mobile.
 */
export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface Ramp {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Height at the low edge and high edge. */
  y0: number;
  y1: number;
  /** Axis along which height rises: '+x', '-x', '+z' or '-z'. */
  dir: '+x' | '-x' | '+z' | '-z';
}

export type HeightFn = (x: number, z: number) => number;

export interface MoveResult {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
  groundY: number;
  /** True when horizontal movement was blocked by a wall this step. */
  hitWall: boolean;
}

export class CollisionWorld {
  readonly boxes: AABB[] = [];
  readonly ramps: Ramp[] = [];
  terrain: HeightFn = () => 0;
  /** World half-extent; player is kept inside [-bound, bound]. */
  bound = Infinity;

  addBox(b: AABB): void {
    this.boxes.push(b);
  }

  addRamp(r: Ramp): void {
    this.ramps.push(r);
  }

  rampHeight(r: Ramp, x: number, z: number): number | null {
    if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) return null;
    let t: number;
    switch (r.dir) {
      case '+x':
        t = (x - r.minX) / (r.maxX - r.minX);
        break;
      case '-x':
        t = (r.maxX - x) / (r.maxX - r.minX);
        break;
      case '+z':
        t = (z - r.minZ) / (r.maxZ - r.minZ);
        break;
      case '-z':
        t = (r.maxZ - z) / (r.maxZ - r.minZ);
        break;
    }
    return r.y0 + (r.y1 - r.y0) * t;
  }

  /**
   * Highest walkable surface under (x, z) that is not above `maxY`.
   * Samples the footprint centre plus 4 points at `radius` so the player can stand on edges.
   */
  groundHeight(x: number, z: number, maxY: number, radius = 0): number {
    let best = this.surfaceAt(x, z, maxY);
    if (radius > 0) {
      const r = radius * 0.7;
      best = Math.max(best, this.surfaceAt(x + r, z, maxY), this.surfaceAt(x - r, z, maxY), this.surfaceAt(x, z + r, maxY), this.surfaceAt(x, z - r, maxY));
    }
    return best;
  }

  private surfaceAt(x: number, z: number, maxY: number): number {
    let best = this.terrain(x, z);
    for (const b of this.boxes) {
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && b.maxY <= maxY && b.maxY > best) best = b.maxY;
    }
    for (const r of this.ramps) {
      const h = this.rampHeight(r, x, z);
      if (h !== null && h <= maxY && h > best) best = h;
    }
    return best;
  }

  /** Is the cylinder at (x, feetY, z) overlapping any box (above step height)? */
  overlapsBox(x: number, feetY: number, z: number, radius: number, height: number, stepHeight: number): boolean {
    const bottom = feetY + stepHeight;
    const top = feetY + height;
    for (const b of this.boxes) {
      if (b.maxY <= bottom || b.minY >= top) continue;
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  }

  /**
   * Pushes a cylinder out of all boxes it overlaps horizontally. Boxes whose top is within
   * `stepHeight` of the feet are ignored (they are stepped onto via groundHeight instead).
   * Mutates and returns `out`.
   */
  resolveHorizontal(x: number, feetY: number, z: number, radius: number, height: number, stepHeight: number, out: { x: number; z: number; hit: boolean }): { x: number; z: number; hit: boolean } {
    out.x = x;
    out.z = z;
    out.hit = false;
    const bottom = feetY + stepHeight;
    const top = feetY + height;
    // Two passes handle corners where two boxes meet.
    for (let pass = 0; pass < 2; pass++) {
      for (const b of this.boxes) {
        if (b.maxY <= bottom || b.minY >= top) continue;
        const cx = Math.max(b.minX, Math.min(out.x, b.maxX));
        const cz = Math.max(b.minZ, Math.min(out.z, b.maxZ));
        let dx = out.x - cx;
        let dz = out.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        out.hit = true;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          out.x += (dx / d) * push;
          out.z += (dz / d) * push;
        } else {
          // Centre is inside the box: push out along the shallowest axis.
          const left = out.x - b.minX;
          const right = b.maxX - out.x;
          const back = out.z - b.minZ;
          const front = b.maxZ - out.z;
          const m = Math.min(left, right, back, front);
          if (m === left) out.x = b.minX - radius;
          else if (m === right) out.x = b.maxX + radius;
          else if (m === back) out.z = b.minZ - radius;
          else out.z = b.maxZ + radius;
          dx = 0;
          dz = 0;
        }
      }
    }
    if (Number.isFinite(this.bound)) {
      const lim = this.bound - radius;
      if (out.x < -lim || out.x > lim || out.z < -lim || out.z > lim) out.hit = true;
      out.x = Math.max(-lim, Math.min(lim, out.x));
      out.z = Math.max(-lim, Math.min(lim, out.z));
    }
    return out;
  }

  /** Lowest box bottom above the head, for ceiling bumps. Returns Infinity if none. */
  ceilingHeight(x: number, z: number, feetY: number, radius: number): number {
    let best = Infinity;
    for (const b of this.boxes) {
      if (b.minY < feetY) continue;
      if (x + radius * 0.5 < b.minX || x - radius * 0.5 > b.maxX || z + radius * 0.5 < b.minZ || z - radius * 0.5 > b.maxZ) continue;
      if (b.minY < best) best = b.minY;
    }
    return best;
  }

  /**
   * Ray vs boxes: returns the nearest hit distance along (dir normalised) up to maxDist,
   * or maxDist when unobstructed. Used for camera collision.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
    let nearest = maxDist;
    for (const b of this.boxes) {
      const t = rayAABB(ox, oy, oz, dx, dy, dz, b);
      if (t !== null && t < nearest) nearest = t;
    }
    // Terrain: march coarsely so the camera does not dip under hills.
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      const t = (nearest * i) / steps;
      const y = oy + dy * t;
      if (y < this.terrain(ox + dx * t, oz + dz * t) + 0.15) {
        nearest = Math.max(0, (nearest * (i - 1)) / steps);
        break;
      }
    }
    return nearest;
  }
}

let slabMin = 0;
let slabMax = 0;
/** Intersect one slab; updates slabMin/slabMax. Returns false on a miss. Allocation-free. */
function slab(o: number, d: number, mn: number, mx: number): boolean {
  if (Math.abs(d) < 1e-9) return o >= mn && o <= mx;
  let t1 = (mn - o) / d;
  let t2 = (mx - o) / d;
  if (t1 > t2) {
    const tmp = t1;
    t1 = t2;
    t2 = tmp;
  }
  if (t1 > slabMin) slabMin = t1;
  if (t2 < slabMax) slabMax = t2;
  return slabMin <= slabMax;
}

export function rayAABB(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, b: AABB): number | null {
  slabMin = -Infinity;
  slabMax = Infinity;
  if (!slab(ox, dx, b.minX, b.maxX) || !slab(oy, dy, b.minY, b.maxY) || !slab(oz, dz, b.minZ, b.maxZ)) return null;
  if (slabMax < 0) return null;
  return slabMin >= 0 ? slabMin : 0; // origin inside box => 0
}
