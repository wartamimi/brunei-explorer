import { describe, expect, it } from 'vitest';
import { CollisionWorld, rayAABB } from '../../src/player/PlayerCollision';

function world(): CollisionWorld {
  const w = new CollisionWorld();
  w.addBox({ minX: 2, maxX: 4, minY: 0, maxY: 3, minZ: -1, maxZ: 1 }); // wall
  w.addBox({ minX: -4, maxX: -2, minY: 0, maxY: 0.3, minZ: -1, maxZ: 1 }); // step
  w.addRamp({ minX: 10, maxX: 14, minZ: 0, maxZ: 4, y0: 0, y1: 2, dir: '+x' });
  return w;
}

describe('CollisionWorld', () => {
  it('pushes a cylinder out of a wall', () => {
    const out = { x: 0, z: 0, hit: false };
    world().resolveHorizontal(1.8, 0, 0, 0.35, 1.75, 0.45, out);
    expect(out.hit).toBe(true);
    expect(out.x).toBeCloseTo(2 - 0.35, 5);
  });

  it('ignores obstacles lower than step height (they are stepped onto instead)', () => {
    const w = world();
    const out = { x: 0, z: 0, hit: false };
    w.resolveHorizontal(-3, 0, 0, 0.35, 1.75, 0.45, out);
    expect(out.hit).toBe(false);
    expect(w.groundHeight(-3, 0, 0 + 0.45)).toBeCloseTo(0.3);
  });

  it('cannot stand on top of boxes above maxY', () => {
    expect(world().groundHeight(3, 0, 0.45)).toBe(0);
    expect(world().groundHeight(3, 0, 3.2)).toBe(3);
  });

  it('interpolates ramp height', () => {
    const w = world();
    expect(w.groundHeight(12, 2, 10)).toBeCloseTo(1);
    expect(w.groundHeight(14, 2, 10)).toBeCloseTo(2);
  });

  it('uses terrain height function', () => {
    const w = world();
    w.terrain = (x) => x * 0.1;
    expect(w.groundHeight(-10, 5, 10)).toBeCloseTo(-1);
  });

  it('raycast reports wall distance for camera collision', () => {
    const d = world().raycast(0, 1, 0, 1, 0, 0, 10);
    expect(d).toBeCloseTo(2);
    expect(world().raycast(0, 1, 0, -1, 0, 0, 10)).toBe(10);
  });

  it('ray vs AABB handles inside-origin and misses', () => {
    const b = { minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 };
    expect(rayAABB(0.5, 0.5, 0.5, 1, 0, 0, b)).toBe(0);
    expect(rayAABB(-1, 5, 0.5, 1, 0, 0, b)).toBeNull();
    expect(rayAABB(-1, 0.5, 0.5, 1, 0, 0, b)).toBeCloseTo(1);
  });

  it('keeps the player within world bounds', () => {
    const w = world();
    w.bound = 50;
    const out = { x: 0, z: 0, hit: false };
    w.resolveHorizontal(80, 0, -80, 0.35, 1.75, 0.45, out);
    expect(out.x).toBeCloseTo(49.65);
    expect(out.z).toBeCloseTo(-49.65);
  });
});
