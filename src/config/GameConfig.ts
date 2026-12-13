/**
 * Central tunables. Everything that might need profiling-driven adjustment lives here
 * rather than as magic numbers in systems.
 */
export const GameConfig = {
  version: '0.6.1',

  player: {
    walkSpeed: 2.2, // m/s
    runSpeed: 6.0, // m/s
    acceleration: 18, // m/s^2 toward target speed on ground
    airControl: 0.35, // fraction of ground acceleration while airborne
    jumpVelocity: 6.5, // m/s (~1.05 m apex at gravity 20)
    gravity: 20, // m/s^2 (slightly heavier than real for snappier feel)
    turnSpeed: 12, // rad/s slerp factor for facing direction
    radius: 0.35, // collision cylinder radius
    height: 1.75, // collision cylinder height
    stepHeight: 0.45, // max ledge the player can step onto without jumping
    landingHardVelocity: 9, // downward speed that triggers the heavy landing pose
  },

  camera: {
    fov: 60,
    near: 0.1,
    distance: 5.5,
    minDistance: 1.6,
    maxDistance: 9,
    pivotHeight: 1.55,
    shoulderOffset: 0.35,
    minPitch: -0.45, // rad, looking up
    maxPitch: 1.1, // rad, looking down
    defaultPitch: 0.28,
    followDamping: 12, // higher = snappier
    collisionPadding: 0.25,
    touchSensitivity: 0.0055, // rad per px
    mouseSensitivity: 0.0035,
    autoRecenterDelay: 2.5, // s without camera input before gently recentering behind the player
  },

  world: {
    /** Chunk size in metres; must match public/world/metadata/world.json (spec 4.2). */
    chunkSize: 1000,
    testAreaSize: 240,
  },

  render: {
    maxPixelRatio: 2,
    targetFps: 45,
    lowFps: 28,
  },

  storage: {
    dbName: 'brunei-explorer',
    dbVersion: 1,
  },
} as const;

export type GameConfigType = typeof GameConfig;
