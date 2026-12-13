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

/** Vertical extrusion of a 2D polygon (a building footprint). Solid, not walkable on top. */
export interface Prism {
  /** Flattened polygon ring x0,z0,x1,z1,... (world metres, no closing vertex). */
  poly: Float64Array;
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Owner key (e.g. chunk id) for bulk removal. */
  owner: string;
  stamp: number;
}

/** Walkable bridge / boardwalk segment with linearly varying deck height. */
export interface Deck {
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  halfWidth: number;
  owner: string;
  stamp: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Uniform grid spatial index; items may live in several cells. */
export class SpatialGrid<T extends { minX: number; maxX: number; minZ: number; maxZ: number; owner: string; stamp: number }> {
  private readonly cells = new Map<number, T[]>();
  private stampCounter = 1;
  count = 0;

  constructor(readonly cellSize = 25) {}

  private key(ix: number, iz: number): number {
    return ix * 200003 + iz;
  }

  add(item: T): void {
    const cs = this.cellSize;
    for (let ix = Math.floor(item.minX / cs); ix <= Math.floor(item.maxX / cs); ix++) {
      for (let iz = Math.floor(item.minZ / cs); iz <= Math.floor(item.maxZ / cs); iz++) {
        const k = this.key(ix, iz);
        let list = this.cells.get(k);
        if (!list) {
          list = [];
          this.cells.set(k, list);
        }
        list.push(item);
      }
    }
    this.count++;
  }

  removeOwner(owner: string): void {
    for (const [k, list] of this.cells) {
      let w = 0;
      for (let i = 0; i < list.length; i++) {
        const it = list[i]!;
        if (it.owner !== owner) list[w++] = it;
      }
      if (w === 0) this.cells.delete(k);
      else list.length = w;
    }
    // `count` stays an upper bound (cheap); it only gates whether queries run at all.
  }

  /** Visit each item whose bbox may overlap the query rectangle exactly once. */
  query(minX: number, minZ: number, maxX: number, maxZ: number, visit: (item: T) => void): void {
    const cs = this.cellSize;
    const stamp = ++this.stampCounter;
    for (let ix = Math.floor(minX / cs); ix <= Math.floor(maxX / cs); ix++) {
      for (let iz = Math.floor(minZ / cs); iz <= Math.floor(maxZ / cs); iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const it = list[i]!;
          if (it.stamp === stamp) continue;
          it.stamp = stamp;
          if (it.maxX < minX || it.minX > maxX || it.maxZ < minZ || it.minZ > maxZ) continue;
          visit(it);
        }
      }
    }
  }
}

export function makePrism(poly: ArrayLike<number>, minY: number, maxY: number, owner: string): Prism {
  const p = Float64Array.from(poly);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i]!;
    const z = p[i + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { poly: p, minY, maxY, minX, maxX, minZ, maxZ, owner, stamp: 0 };
}

export function makeDeck(ax: number, ay: number, az: number, bx: number, by: number, bz: number, halfWidth: number, owner: string): Deck {
  return {
    ax,
    ay,
    az,
    bx,
    by,
    bz,
    halfWidth,
    owner,
    stamp: 0,
    minX: Math.min(ax, bx) - halfWidth,
    maxX: Math.max(ax, bx) + halfWidth,
    minZ: Math.min(az, bz) - halfWidth,
    maxZ: Math.max(az, bz) + halfWidth,
  };
}

/** Point-in-polygon (even-odd) for a flattened ring. */
export function pointInPoly(poly: ArrayLike<number>, x: number, z: number): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = poly[i]!;
    const zi = poly[i + 1]!;
    const xj = poly[j]!;
    const zj = poly[j + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Closest point on segment; writes into `out`, returns squared distance. */
function closestOnSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number, out: { x: number; z: number; t: number }): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  out.x = ax + dx * t;
  out.z = az + dz * t;
  out.t = t;
  const ex = px - out.x;
  const ez = pz - out.z;
  return ex * ex + ez * ez;
}
const tmpClosest = { x: 0, z: 0, t: 0 };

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
  /** Water surface height at a point, or -Infinity where there is no water. */
  waterLevel: HeightFn = () => -Infinity;
  /** Max wading depth before water blocks movement. */
  maxWadeDepth = 0.7;
  readonly prisms = new SpatialGrid<Prism>(25);
  readonly decks = new SpatialGrid<Deck>(25);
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
    this.deckBest = best;
    this.deckMaxY = maxY;
    this.deckX = x;
    this.deckZ = z;
    this.decks.query(x - 0.1, z - 0.1, x + 0.1, z + 0.1, this.visitDeck);
    return this.deckBest;
  }

  private deckBest = 0;
  private deckMaxY = 0;
  private deckX = 0;
  private deckZ = 0;
  private readonly visitDeck = (d: Deck): void => {
    const d2 = closestOnSeg(this.deckX, this.deckZ, d.ax, d.az, d.bx, d.bz, tmpClosest);
    if (d2 > d.halfWidth * d.halfWidth) return;
    const y = d.ay + (d.by - d.ay) * tmpClosest.t;
    if (y <= this.deckMaxY && y > this.deckBest) this.deckBest = y;
  };

  /** True when a vertical cylinder of `radius` at (x, z) between y0..y1 overlaps any prism. */
  blockedByPrism(x: number, z: number, y0: number, y1: number, radius: number): boolean {
    let hit = false;
    this.prisms.query(x - radius, z - radius, x + radius, z + radius, (p) => {
      if (hit || p.maxY <= y0 || p.minY >= y1) return;
      if (pointInPoly(p.poly, x, z)) {
        hit = true;
        return;
      }
      const poly = p.poly;
      for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
        if (closestOnSeg(x, z, poly[j]!, poly[j + 1]!, poly[i]!, poly[i + 1]!, tmpClosest) < radius * radius) {
          hit = true;
          return;
        }
      }
    });
    return hit;
  }

  /** True when standing at (x, z) is possible (not deep water, unless on a deck). */
  isWalkable(x: number, z: number, feetY: number): boolean {
    const w = this.waterLevel(x, z);
    if (w === -Infinity) return true;
    const ground = this.groundHeight(x, z, feetY + 0.6);
    return ground > w - this.maxWadeDepth;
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
    if (this.prisms.count !== 0) {
      this.pBottom = bottom;
      this.pTop = top;
      this.pRadius = radius;
      this.pOut = out;
      for (let pass = 0; pass < 2; pass++) {
        this.prisms.query(out.x - radius, out.z - radius, out.x + radius, out.z + radius, this.visitPrismPush);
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

  private rOx = 0;
  private rOy = 0;
  private rOz = 0;
  private rDx = 0;
  private rDy = 0;
  private rDz = 0;
  private rNear = 0;
  private readonly visitPrismRay = (p: Prism): void => {
    const poly = p.poly;
    const n = poly.length;
    if (pointInPoly(poly, this.rOx, this.rOz) && this.rOy > p.minY && this.rOy < p.maxY) return; // pivot inside: ignore
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const ax = poly[j]!;
      const az = poly[j + 1]!;
      const ex = poly[i]! - ax;
      const ez = poly[i + 1]! - az;
      const den = this.rDx * ez - this.rDz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const wx = ax - this.rOx;
      const wz = az - this.rOz;
      const t = (wx * ez - wz * ex) / den;
      const u = (wx * this.rDz - wz * this.rDx) / den;
      if (t < 0 || t >= this.rNear || u < 0 || u > 1) continue;
      const y = this.rOy + this.rDy * t;
      if (y < p.minY || y > p.maxY) continue;
      this.rNear = t;
    }
  };

  private pBottom = 0;
  private pTop = 0;
  private pRadius = 0;
  private pOut: { x: number; z: number; hit: boolean } = { x: 0, z: 0, hit: false };
  private readonly visitPrismPush = (p: Prism): void => {
    if (p.maxY <= this.pBottom || p.minY >= this.pTop) return;
    const o = this.pOut;
    const r = this.pRadius;
    const poly = p.poly;
    // nearest edge point
    let best = Infinity;
    let bx = 0;
    let bz = 0;
    const n = poly.length;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const d2 = closestOnSeg(o.x, o.z, poly[j]!, poly[j + 1]!, poly[i]!, poly[i + 1]!, tmpClosest);
      if (d2 < best) {
        best = d2;
        bx = tmpClosest.x;
        bz = tmpClosest.z;
      }
    }
    const inside = pointInPoly(poly, o.x, o.z);
    if (!inside && best >= r * r) return;
    const d = Math.sqrt(best);
    o.hit = true;
    if (d < 1e-6) return;
    const nx = (o.x - bx) / d;
    const nz = (o.z - bz) / d;
    if (inside) {
      o.x = bx - nx * r;
      o.z = bz - nz * r;
    } else {
      o.x = bx + nx * r;
      o.z = bz + nz * r;
    }
  };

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
    if (this.prisms.count !== 0) {
      this.rOx = ox;
      this.rOy = oy;
      this.rOz = oz;
      this.rDx = dx;
      this.rDy = dy;
      this.rDz = dz;
      this.rNear = nearest;
      const ex = ox + dx * nearest;
      const ez = oz + dz * nearest;
      this.prisms.query(Math.min(ox, ex), Math.min(oz, ez), Math.max(ox, ex), Math.max(oz, ez), this.visitPrismRay);
      nearest = this.rNear;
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
