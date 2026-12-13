import * as THREE from 'three';
import { GameConfig } from '../config/GameConfig';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from './PlayerCollision';

const ZOOM_PRESETS = [3.2, 5.5, 8] as const;

/**
 * Orbit-style third-person camera with damping, zoom, pitch limits, auto-recentre and
 * collision against world boxes/terrain so it never ends up inside walls (spec 2.2).
 */
export class ThirdPersonCamera {
  yaw = 0;
  pitch: number = GameConfig.camera.defaultPitch;
  distance: number = GameConfig.camera.distance;
  /** Current (possibly collision-shortened) distance, smoothed. */
  private currentDistance: number = GameConfig.camera.distance;
  private readonly pivot = new THREE.Vector3();
  private readonly smoothedPivot = new THREE.Vector3();
  private initialized = false;
  private idleLook = 0;
  private zoomPresetIndex = 1;
  private readonly cfg = GameConfig.camera;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    private readonly world: CollisionWorld,
  ) {}

  cycleZoomPreset(): void {
    this.zoomPresetIndex = (this.zoomPresetIndex + 1) % ZOOM_PRESETS.length;
    this.distance = ZOOM_PRESETS[this.zoomPresetIndex]!;
  }

  snapBehind(facing: number): void {
    this.yaw = facing + Math.PI;
    this.initialized = false;
  }

  update(dt: number, input: InputState, target: { x: number; y: number; z: number }, playerFacing: number, playerMoving: boolean): void {
    const c = this.cfg;
    // --- Rotation from input ---
    this.yaw -= input.lookYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + input.lookPitch, c.minPitch, c.maxPitch);
    if (input.zoom !== 0) this.distance = THREE.MathUtils.clamp(this.distance + input.zoom, c.minDistance, c.maxDistance);

    // Gentle auto-recentre behind the player while moving without camera input.
    if (input.lookYaw !== 0 || input.lookPitch !== 0) this.idleLook = 0;
    else this.idleLook += dt;
    if (playerMoving && this.idleLook > c.autoRecenterDelay) {
      const behind = playerFacing + Math.PI;
      let d = (behind - this.yaw) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      this.yaw += d * Math.min(1, dt * 0.8);
    }

    // --- Pivot follow with damping ---
    this.pivot.set(target.x, target.y + c.pivotHeight, target.z);
    if (!this.initialized) {
      this.smoothedPivot.copy(this.pivot);
      this.currentDistance = this.distance;
      this.initialized = true;
    } else {
      const k = 1 - Math.exp(-c.followDamping * dt);
      this.smoothedPivot.lerp(this.pivot, k);
      // Vertical follow is a bit looser so jumps don't jolt the view.
    }

    // Over-the-shoulder offset to the camera's right.
    const sx = Math.cos(this.yaw) * c.shoulderOffset;
    const sz = -Math.sin(this.yaw) * c.shoulderOffset;
    const px = this.smoothedPivot.x + sx;
    const py = this.smoothedPivot.y;
    const pz = this.smoothedPivot.z + sz;

    // Direction from pivot to camera.
    const cp = Math.cos(this.pitch);
    const dx = Math.sin(this.yaw) * cp;
    const dy = Math.sin(this.pitch);
    const dz = Math.cos(this.yaw) * cp;

    // --- Collision: shorten the boom if something is between pivot and camera ---
    const hit = this.world.raycast(px, py, pz, dx, dy, dz, this.distance + c.collisionPadding);
    const allowed = Math.max(c.minDistance * 0.5, hit - c.collisionPadding);
    const wanted = Math.min(this.distance, allowed);
    // Pull in instantly (no clipping), ease back out smoothly.
    if (wanted < this.currentDistance) this.currentDistance = wanted;
    else this.currentDistance += (wanted - this.currentDistance) * (1 - Math.exp(-4 * dt));

    this.camera.position.set(px + dx * this.currentDistance, py + dy * this.currentDistance, pz + dz * this.currentDistance);
    this.camera.lookAt(px, py, pz);
  }

  get effectiveDistance(): number {
    return this.currentDistance;
  }
}
