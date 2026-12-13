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

import { makeDeck, makePrism, pointInPoly } from '../../src/player/PlayerCollision';
import { PlayerController } from '../../src/player/PlayerController';
import { createInputState } from '../../src/input/InputState';

describe('prisms, decks and water', () => {
  // A rotated square building (diamond) centred at (10, 0) with half-diagonal 4.
  const diamond = [10, -4, 14, 0, 10, 4, 6, 0];

  it('point in polygon', () => {
    expect(pointInPoly(diamond, 10, 0)).toBe(true);
    expect(pointInPoly(diamond, 13.5, 3.5)).toBe(false);
  });

  it('pushes the player out of a rotated building footprint', () => {
    const w = new CollisionWorld();
    w.prisms.add(makePrism(diamond, 0, 8, 'c'));
    const out = { x: 0, z: 0, hit: false };
    w.resolveHorizontal(6.2, 0, 0, 0.35, 1.75, 0.45, out);
    expect(out.hit).toBe(true);
    expect(out.x).toBeLessThan(6.0);
    // stilt building raised above the player's head does not block
    const w2 = new CollisionWorld();
    w2.prisms.add(makePrism(diamond, 3, 8, 'c'));
    w2.resolveHorizontal(10, 0, 0, 0.35, 1.75, 0.45, out);
    expect(out.hit).toBe(false);
  });

  it('camera ray stops at a building wall and removal by owner works', () => {
    const w = new CollisionWorld();
    w.prisms.add(makePrism(diamond, 0, 8, 'chunk-a'));
    expect(w.raycast(0, 1, 0, 1, 0, 0, 20)).toBeCloseTo(6);
    w.prisms.removeOwner('chunk-a');
    expect(w.raycast(0, 1, 0, 1, 0, 0, 20)).toBe(20);
  });

  it('decks are walkable and interpolate height', () => {
    const w = new CollisionWorld();
    w.decks.add(makeDeck(0, 2, 0, 100, 4, 0, 1.5, 'c'));
    expect(w.groundHeight(50, 0.5, 10)).toBeCloseTo(3);
    expect(w.groundHeight(50, 3, 10)).toBe(0);
  });

  it('deep water blocks the player but a boardwalk lets them cross', () => {
    const w = new CollisionWorld();
    w.terrain = (x) => (x > 5 ? -3 : 0.5);
    w.waterLevel = (x) => (x > 5 ? 0 : -Infinity);
    const c = new PlayerController(w);
    const input = createInputState();
    for (let i = 0; i < 300; i++) {
      Object.assign(input, createInputState(), { moveX: 1 });
      c.update(1 / 60, input, 0);
    }
    expect(c.state.x).toBeLessThan(5.5);
    w.decks.add(makeDeck(0, 0.8, 0, 40, 0.8, 0, 1.2, 'c'));
    for (let i = 0; i < 300; i++) {
      Object.assign(input, createInputState(), { moveX: 1 });
      c.update(1 / 60, input, 0);
    }
    expect(c.state.x).toBeGreaterThan(10);
    expect(c.state.y).toBeCloseTo(0.8);
  });
});
