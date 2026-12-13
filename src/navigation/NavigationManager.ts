/**
 * Destination guidance (Phase 6). Guidance is a straight-line bearing and distance to the
 * chosen point; turn-by-turn road routing is not implemented yet (see docs/ROADMAP.md).
 */
export interface Destination {
  id: string;
  name: string;
  x: number;
  z: number;
  arriveRadius: number;
}

export interface Guidance {
  distance: number;
  /** Bearing in radians in world XZ (0 = north/-Z, clockwise positive). */
  bearing: number;
  /** Angle relative to the camera's view direction (0 = straight ahead). */
  relative: number;
}

/** Compass bearing from a to b where 0 = north (-Z) and PI/2 = east (+X). */
export function bearingTo(ax: number, az: number, bx: number, bz: number): number {
  return Math.atan2(bx - ax, -(bz - az));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

export class NavigationManager {
  destination: Destination | null = null;
  onArrive: ((d: Destination) => void) | null = null;
  readonly guidance: Guidance = { distance: 0, bearing: 0, relative: 0 };

  set(d: Destination | null): void {
    this.destination = d;
  }

  /** cameraYaw: ThirdPersonCamera yaw (camera sits at yaw, looks toward yaw + PI). */
  update(x: number, z: number, cameraYaw: number): Guidance | null {
    const d = this.destination;
    if (!d) return null;
    const g = this.guidance;
    g.distance = Math.hypot(d.x - x, d.z - z);
    g.bearing = bearingTo(x, z, d.x, d.z);
    // Camera forward direction in world: from camera toward player.
    const fx = -Math.sin(cameraYaw);
    const fz = -Math.cos(cameraYaw);
    const viewBearing = Math.atan2(fx, -fz);
    let rel = g.bearing - viewBearing;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    g.relative = rel;
    if (g.distance <= d.arriveRadius) {
      this.destination = null;
      this.onArrive?.(d);
    }
    return g;
  }
}
