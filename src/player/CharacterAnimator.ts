import type { PlayerRig } from './Player';
import type { MotionState } from './PlayerController';

interface Pose {
  thighSwing: number;
  kneeBend: number;
  armSwing: number;
  elbowBend: number;
  lean: number;
  hipDrop: number;
  bounce: number;
  armRaise: number;
  tuck: number;
}

const POSES: Record<MotionState, Pose> = {
  idle: { thighSwing: 0, kneeBend: 0.05, armSwing: 0, elbowBend: 0.15, lean: 0, hipDrop: 0, bounce: 0, armRaise: 0.08, tuck: 0 },
  walk: { thighSwing: 0.5, kneeBend: 0.55, armSwing: 0.45, elbowBend: 0.3, lean: 0.05, hipDrop: 0.02, bounce: 0.035, armRaise: 0.08, tuck: 0 },
  run: { thighSwing: 0.85, kneeBend: 1.2, armSwing: 0.9, elbowBend: 1.35, lean: 0.22, hipDrop: 0.06, bounce: 0.07, armRaise: 0.12, tuck: 0 },
  jump: { thighSwing: 0, kneeBend: 0.3, armSwing: 0, elbowBend: 0.6, lean: 0.05, hipDrop: 0, bounce: 0, armRaise: 0.9, tuck: 0.6 },
  fall: { thighSwing: 0, kneeBend: 0.2, armSwing: 0, elbowBend: 0.4, lean: -0.05, hipDrop: 0, bounce: 0, armRaise: 1.2, tuck: 0.2 },
  land: { thighSwing: 0, kneeBend: 0.3, armSwing: 0, elbowBend: 0.5, lean: 0.25, hipDrop: 0.22, bounce: 0, armRaise: 0.35, tuck: 0.9 },
};

/**
 * Procedural animation for the placeholder rig: idle breathing, walk and run cycles,
 * jump, fall and landing poses, blended smoothly between states.
 * When a rigged GLB is introduced this is replaced by THREE.AnimationMixer clips with the
 * same MotionState inputs.
 */
export class CharacterAnimator {
  private phase = 0;
  private time = 0;
  private readonly current: Pose = { ...POSES.idle };

  constructor(private readonly rig: PlayerRig) {}

  update(dt: number, motion: MotionState, horizontalSpeed: number, landImpact: number): void {
    this.time += dt;
    const target = POSES[motion];
    const k = Math.min(1, dt * (motion === 'land' ? 20 : 10));
    const c = this.current;
    for (const key of Object.keys(c) as (keyof Pose)[]) {
      let t = target[key];
      if (motion === 'land' && (key === 'hipDrop' || key === 'tuck')) t *= 0.4 + landImpact * 0.6;
      c[key] += (t - c[key]) * k;
    }

    // Stride frequency follows ground speed so feet don't skate.
    const strideLength = motion === 'run' ? 2.1 : 1.3;
    if (motion === 'walk' || motion === 'run') this.phase += (horizontalSpeed / strideLength) * Math.PI * 2 * dt;

    const s = Math.sin(this.phase);
    const r = this.rig;
    const breathe = Math.sin(this.time * 2.2) * 0.012;

    r.hips.position.y = r.hipHeight - c.hipDrop + Math.abs(Math.cos(this.phase)) * c.bounce - c.bounce * 0.5;
    r.spine.rotation.x = c.lean + breathe;
    r.spine.rotation.y = s * c.armSwing * 0.12;
    r.head.rotation.x = -c.lean * 0.6;

    r.thighL.rotation.x = -s * c.thighSwing - c.tuck;
    r.thighR.rotation.x = s * c.thighSwing - c.tuck;
    // Knee bends mostly while the leg swings forward.
    r.shinL.rotation.x = c.kneeBend * Math.max(0, Math.sin(this.phase - 1.2)) + c.tuck * 1.4 + 0.05;
    r.shinR.rotation.x = c.kneeBend * Math.max(0, Math.sin(this.phase + Math.PI - 1.2)) + c.tuck * 1.4 + 0.05;

    r.armL.rotation.x = s * c.armSwing;
    r.armR.rotation.x = -s * c.armSwing;
    r.armL.rotation.z = c.armRaise;
    r.armR.rotation.z = -c.armRaise;
    r.forearmL.rotation.x = -c.elbowBend;
    r.forearmR.rotation.x = -c.elbowBend;
  }
}
