import { describe, expect, it } from 'vitest';
import { GameConfig } from '../../src/config/GameConfig';
import { createInputState } from '../../src/input/InputState';
import { CollisionWorld } from '../../src/player/PlayerCollision';
import { PlayerController, angleDelta, cameraRelativeDirection } from '../../src/player/PlayerController';

const DT = 1 / 60;

function sim(ctrl: PlayerController, seconds: number, mut: (i: ReturnType<typeof createInputState>, t: number) => void, yaw = 0): void {
  const input = createInputState();
  for (let t = 0; t < seconds; t += DT) {
    Object.assign(input, createInputState());
    mut(input, t);
    ctrl.update(DT, input, yaw);
  }
}

describe('camera-relative movement', () => {
  it('forward with camera yaw 0 moves toward -Z (north)', () => {
    const d = cameraRelativeDirection(0, 1, 0, { x: 0, z: 0 });
    expect(d.x).toBeCloseTo(0);
    expect(d.z).toBeCloseTo(-1);
  });
  it('right with camera yaw 0 moves toward +X', () => {
    const d = cameraRelativeDirection(1, 0, 0, { x: 0, z: 0 });
    expect(d.x).toBeCloseTo(1);
    expect(d.z).toBeCloseTo(0);
  });
  it('forward follows camera rotation', () => {
    const d = cameraRelativeDirection(0, 1, Math.PI / 2, { x: 0, z: 0 });
    expect(d.x).toBeCloseTo(-1);
    expect(d.z).toBeCloseTo(0);
  });
  it('angleDelta wraps', () => {
    expect(angleDelta(3, -3)).toBeCloseTo(2 * Math.PI - 6);
  });
});

describe('PlayerController', () => {
  it('walks at walk speed and runs at run speed', () => {
    const c = new PlayerController(new CollisionWorld());
    sim(c, 1, (i) => (i.moveY = 1));
    expect(c.horizontalSpeed).toBeCloseTo(GameConfig.player.walkSpeed, 1);
    expect(c.state.motion).toBe('walk');
    sim(c, 1, (i) => {
      i.moveY = 1;
      i.run = true;
    });
    expect(c.horizontalSpeed).toBeCloseTo(GameConfig.player.runSpeed, 1);
    expect(c.state.motion).toBe('run');
    expect(c.state.z).toBeLessThan(-5);
  });

  it('decelerates to idle when input stops', () => {
    const c = new PlayerController(new CollisionWorld());
    sim(c, 1, (i) => (i.moveY = 1));
    sim(c, 1, () => {});
    expect(c.horizontalSpeed).toBe(0);
    expect(c.state.motion).toBe('idle');
  });

  it('turns to face movement direction', () => {
    const c = new PlayerController(new CollisionWorld());
    sim(c, 1, (i) => (i.moveX = 1));
    expect(Math.abs(angleDelta(c.state.facing, Math.PI / 2))).toBeLessThan(0.05);
  });

  it('jumps, reaches ~1 m apex, and lands', () => {
    const c = new PlayerController(new CollisionWorld());
    let maxY = 0;
    let landed = 0;
    c.events.onLand = () => landed++;
    sim(c, 1.2, (i, t) => {
      if (t < DT) i.jumpPressed = true;
      maxY = Math.max(maxY, c.state.y);
    });
    expect(maxY).toBeGreaterThan(0.95);
    expect(maxY).toBeLessThan(1.2);
    expect(c.state.grounded).toBe(true);
    expect(landed).toBe(1);
  });

  it('cannot double jump in the air', () => {
    const c = new PlayerController(new CollisionWorld());
    let maxY = 0;
    sim(c, 1.5, (i, t) => {
      if (t < DT || (t > 0.2 && t < 0.2 + DT)) i.jumpPressed = true;
      maxY = Math.max(maxY, c.state.y);
    });
    expect(maxY).toBeLessThan(1.2);
  });

  it('is blocked by walls and slides along them', () => {
    const w = new CollisionWorld();
    w.addBox({ minX: -10, maxX: 10, minY: 0, maxY: 3, minZ: -3, maxZ: -2 });
    const c = new PlayerController(w);
    // Push diagonally into the wall: z stops, x keeps moving
    sim(c, 2, (i) => {
      i.moveY = 1;
      i.moveX = 1;
    });
    expect(c.state.z).toBeGreaterThan(-2 + GameConfig.player.radius - 0.01);
    expect(c.state.x).toBeGreaterThan(1.5);
  });

  it('steps onto low ledges but not high ones', () => {
    const w = new CollisionWorld();
    w.addBox({ minX: -5, maxX: 5, minY: 0, maxY: 0.3, minZ: -7.5, maxZ: -2 });
    w.addBox({ minX: -5, maxX: 5, minY: 0, maxY: 1.0, minZ: -12, maxZ: -7.5 });
    const c = new PlayerController(w);
    sim(c, 3, (i) => (i.moveY = 1));
    expect(c.state.y).toBeCloseTo(0.3);
    expect(c.state.z).toBeGreaterThan(-7.5);
    // Jumping gets onto the 1.0 m box
    sim(c, 1.5, (i, t) => {
      i.moveY = 1;
      if (t < DT) i.jumpPressed = true;
    });
    expect(c.state.y).toBeCloseTo(1.0);
  });

  it('walks up ramps and stays grounded walking down', () => {
    const w = new CollisionWorld();
    w.addRamp({ minX: -2, maxX: 2, minZ: -10, maxZ: -2, y0: 0, y1: 2, dir: '-z' });
    w.addBox({ minX: -2, maxX: 2, minY: 0, maxY: 2, minZ: -14, maxZ: -10 });
    const c = new PlayerController(w);
    sim(c, 5, (i) => (i.moveY = 1));
    expect(c.state.y).toBeCloseTo(2);
    let airborneFrames = 0;
    sim(c, 6, (i) => {
      i.moveY = -1;
      if (!c.state.grounded) airborneFrames++;
    });
    expect(c.state.y).toBeCloseTo(0);
    expect(airborneFrames).toBeLessThan(3);
  });
});
