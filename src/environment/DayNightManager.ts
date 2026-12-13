import * as THREE from 'three';

/**
 * Day/night cycle (Phase 6). Brunei sits ~4.9°N, so day length is close to 12 h all year:
 * sunrise is modelled at ~06:15 and sunset at ~18:20 local time, with the sun crossing
 * near the zenith. This is a gameplay approximation, not an ephemeris.
 */
export const SUNRISE = 6.25;
export const SUNSET = 18.35;

export interface SunState {
  /** Degrees above the horizon (negative at night). */
  elevation: number;
  /** Degrees, 90 = east, 270 = west (three.js spherical theta convention used by LightingManager). */
  azimuth: number;
  /** 0 at night, 1 in full day. */
  daylight: number;
  /** 0 by day, 1 at full night. */
  night: number;
  /** 0..1 strength of sunrise/sunset colouring. */
  golden: number;
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function sunStateAt(hours: number): SunState {
  const h = ((hours % 24) + 24) % 24;
  const dayLen = SUNSET - SUNRISE;
  const t = (h - SUNRISE) / dayLen; // 0 sunrise, 1 sunset
  // Sun arc: up to ~80° at noon; below the horizon symmetric at night.
  let elevation: number;
  if (t >= 0 && t <= 1) elevation = Math.sin(t * Math.PI) * 80;
  else {
    const nightLen = 24 - dayLen;
    const tn = ((h - SUNSET + 24) % 24) / nightLen;
    elevation = -Math.sin(tn * Math.PI) * 60;
  }
  const azimuth = t >= 0 && t <= 1 ? 90 + t * 180 : 270;
  const daylight = smooth(-6, 10, elevation);
  const night = 1 - smooth(-10, 4, elevation);
  const golden = Math.max(0, 1 - Math.abs(elevation - 2) / 12) * (elevation > -8 ? 1 : 0);
  return { elevation, azimuth, daylight, night, golden };
}

export function formatClock(hours: number): string {
  const h = ((hours % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export class DayNightManager {
  /** Local time of day in hours. */
  hours = 9.5;
  /** Game hours per real second (default: one game hour per real minute). */
  speed = 1 / 60;
  paused = false;
  state: SunState = sunStateAt(this.hours);
  readonly stars: THREE.Points;
  private readonly starMat: THREE.PointsMaterial;

  constructor(scene: THREE.Scene) {
    const n = 700;
    const pos = new Float32Array(n * 3);
    let seed = 1234567;
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const u = rnd();
      const v = rnd() * 0.95;
      const theta = u * Math.PI * 2;
      const phi = Math.acos(v); // upper hemisphere
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * 900;
      pos[i * 3 + 1] = Math.cos(phi) * 900;
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * 900;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -1;
    this.stars.name = 'Stars';
    scene.add(this.stars);
  }

  setHours(h: number): void {
    this.hours = ((h % 24) + 24) % 24;
    this.state = sunStateAt(this.hours);
  }

  update(dt: number, camera: THREE.Camera, cloud: number): SunState {
    if (!this.paused) this.hours = (this.hours + dt * this.speed) % 24;
    this.state = sunStateAt(this.hours);
    this.starMat.opacity = this.state.night * (1 - cloud * 0.9) * 0.9;
    this.stars.visible = this.starMat.opacity > 0.02;
    this.stars.position.copy(camera.position);
    return this.state;
  }

  dispose(): void {
    this.stars.removeFromParent();
    this.stars.geometry.dispose();
    this.starMat.dispose();
  }
}
