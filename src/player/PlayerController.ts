import { GameConfig } from '../config/GameConfig';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from './PlayerCollision';

export type MotionState = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'land';

export interface PlayerPhysicsState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Facing direction around Y; 0 = facing +Z. */
  facing: number;
  grounded: boolean;
  /** Seconds remaining in the landing recovery pose. */
  landTimer: number;
  /** 0..1 strength of last landing (for animation). */
  landImpact: number;
  motion: MotionState;
}

export function createPhysicsState(x = 0, y = 0, z = 0): PlayerPhysicsState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, facing: Math.PI, grounded: true, landTimer: 0, landImpact: 0, motion: 'idle' };
}

/** Shortest signed angle from a to b. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Converts screen-space stick input into a world-space direction relative to the camera.
 * Camera yaw convention: camera sits at player + (sin yaw, _, cos yaw) * distance, so the
 * camera looks along (-sin yaw, 0, -cos yaw).
 */
export function cameraRelativeDirection(moveX: number, moveY: number, cameraYaw: number, out: { x: number; z: number }): { x: number; z: number } {
  const fx = -Math.sin(cameraYaw);
  const fz = -Math.cos(cameraYaw);
  const rx = Math.cos(cameraYaw);
  const rz = -Math.sin(cameraYaw);
  out.x = fx * moveY + rx * moveX;
  out.z = fz * moveY + rz * moveX;
  return out;
}

export interface PlayerEvents {
  onJump?: () => void;
  onLand?: (impact: number) => void;
}

/**
 * Kinematic third-person character controller: camera-relative movement, acceleration,
 * walking/running, jumping, gravity, ground detection, step-up, wall sliding.
 */
export class PlayerController {
  readonly state: PlayerPhysicsState;
  private readonly dir = { x: 0, z: 0 };
  private readonly push = { x: 0, z: 0, hit: false };
  private readonly cfg = GameConfig.player;
  events: PlayerEvents = {};
  /** Coyote time lets a jump register shortly after walking off a ledge. */
  private coyote = 0;
  private jumpBuffer = 0;

  constructor(
    private readonly world: CollisionWorld,
    spawn: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
  ) {
    this.state = createPhysicsState(spawn.x, spawn.y, spawn.z);
    this.state.y = world.groundHeight(spawn.x, spawn.z, spawn.y + 50, this.cfg.radius);
  }

  teleport(x: number, y: number, z: number, facing?: number): void {
    const s = this.state;
    s.x = x;
    s.z = z;
    s.y = Math.max(y, this.world.groundHeight(x, z, y + 1, this.cfg.radius));
    s.vx = s.vy = s.vz = 0;
    if (facing !== undefined) s.facing = facing;
  }

  update(dt: number, input: InputState, cameraYaw: number): void {
    const s = this.state;
    const c = this.cfg;

    // --- Horizontal intent ----------------------------------------------------
    cameraRelativeDirection(input.moveX, input.moveY, cameraYaw, this.dir);
    const mag = Math.min(1, Math.hypot(this.dir.x, this.dir.z));
    const speed = input.run ? c.runSpeed : c.walkSpeed;
    const targetVX = mag > 0 ? (this.dir.x / mag) * speed * mag : 0;
    const targetVZ = mag > 0 ? (this.dir.z / mag) * speed * mag : 0;
    const accel = c.acceleration * (s.grounded ? 1 : c.airControl);
    const maxDv = accel * dt;
    const dvx = targetVX - s.vx;
    const dvz = targetVZ - s.vz;
    const dvLen = Math.hypot(dvx, dvz);
    if (dvLen <= maxDv || dvLen === 0) {
      s.vx = targetVX;
      s.vz = targetVZ;
    } else {
      s.vx += (dvx / dvLen) * maxDv;
      s.vz += (dvz / dvLen) * maxDv;
    }

    // Face the movement direction.
    if (mag > 0.05) {
      const targetFacing = Math.atan2(this.dir.x, this.dir.z);
      const d = angleDelta(s.facing, targetFacing);
      s.facing += d * Math.min(1, c.turnSpeed * dt);
    }

    // --- Jump -----------------------------------------------------------------
    this.coyote = s.grounded ? 0.12 : Math.max(0, this.coyote - dt);
    this.jumpBuffer = input.jumpPressed ? 0.12 : Math.max(0, this.jumpBuffer - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0 && s.landTimer < 0.15) {
      s.vy = c.jumpVelocity;
      s.grounded = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      this.events.onJump?.();
    }

    // --- Horizontal move + collision -----------------------------------------
    const nx = s.x + s.vx * dt;
    const nz = s.z + s.vz * dt;
    this.world.resolveHorizontal(nx, s.y, nz, c.radius, c.height, c.stepHeight, this.push);
    // Wall slide: remove velocity component that was cancelled by the push.
    if (this.push.hit) {
      const realVx = (this.push.x - s.x) / dt;
      const realVz = (this.push.z - s.z) / dt;
      s.vx = Math.abs(realVx) < Math.abs(s.vx) ? realVx : s.vx;
      s.vz = Math.abs(realVz) < Math.abs(s.vz) ? realVz : s.vz;
    }
    // Deep water blocks movement (unless standing on a bridge/boardwalk deck).
    if (!this.world.isWalkable(this.push.x, this.push.z, s.y) && this.world.isWalkable(s.x, s.z, s.y)) {
      if (this.world.isWalkable(this.push.x, s.z, s.y)) {
        this.push.z = s.z;
        s.vz = 0;
      } else if (this.world.isWalkable(s.x, this.push.z, s.y)) {
        this.push.x = s.x;
        s.vx = 0;
      } else {
        this.push.x = s.x;
        this.push.z = s.z;
        s.vx = 0;
        s.vz = 0;
      }
    }
    s.x = this.push.x;
    s.z = this.push.z;

    // --- Vertical -------------------------------------------------------------
    const wasGrounded = s.grounded;
    s.vy -= c.gravity * dt;
    let ny = s.y + s.vy * dt;

    const ceiling = this.world.ceilingHeight(s.x, s.z, s.y + 0.1, c.radius);
    if (ny + c.height > ceiling && s.vy > 0) {
      ny = ceiling - c.height;
      s.vy = 0;
    }

    const groundY = this.world.groundHeight(s.x, s.z, s.y + c.stepHeight, c.radius);
    if (ny <= groundY) {
      // Landed or walking on ground.
      if (!wasGrounded) {
        const impact = Math.min(1, -s.vy / c.landingHardVelocity);
        s.landImpact = impact;
        s.landTimer = 0.12 + 0.25 * impact;
        this.events.onLand?.(impact);
      }
      ny = groundY;
      s.vy = 0;
      s.grounded = true;
    } else if (wasGrounded && s.vy <= 0 && s.y - groundY <= c.stepHeight) {
      // Stick to ground when walking down slopes / small steps.
      ny = groundY;
      s.vy = 0;
      s.grounded = true;
    } else {
      s.grounded = false;
    }
    s.y = ny;
    s.landTimer = Math.max(0, s.landTimer - dt);

    // Safety net: never fall out of the world.
    if (s.y < -50) this.teleport(0, 5, 0);

    // --- Motion state for animation -----------------------------------------
    const hSpeed = Math.hypot(s.vx, s.vz);
    if (!s.grounded) s.motion = s.vy > 0 ? 'jump' : 'fall';
    else if (s.landTimer > 0) s.motion = 'land';
    else if (hSpeed > (c.walkSpeed + c.runSpeed) * 0.5) s.motion = 'run';
    else if (hSpeed > 0.15) s.motion = 'walk';
    else s.motion = 'idle';
  }

  get horizontalSpeed(): number {
    return Math.hypot(this.state.vx, this.state.vz);
  }
}
