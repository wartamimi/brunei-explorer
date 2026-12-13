/**
 * Device-agnostic input snapshot. Every input source (touch, keyboard/mouse, later gamepad)
 * writes into this shape; gameplay code only ever reads it. (Spec 2.1: input abstraction.)
 */
export interface InputState {
  /** Movement intent in screen space: x = right, y = forward. Magnitude 0..1. */
  moveX: number;
  moveY: number;
  /** Camera look delta accumulated this frame, in radians. */
  lookYaw: number;
  lookPitch: number;
  /** Camera zoom delta this frame (positive = zoom out), metres. */
  zoom: number;
  run: boolean;
  /** Edge-triggered: true only on the frame the button went down. */
  jumpPressed: boolean;
  interactPressed: boolean;
  mapPressed: boolean;
  cameraPressed: boolean;
}

export function createInputState(): InputState {
  return {
    moveX: 0,
    moveY: 0,
    lookYaw: 0,
    lookPitch: 0,
    zoom: 0,
    run: false,
    jumpPressed: false,
    interactPressed: false,
    mapPressed: false,
    cameraPressed: false,
  };
}

export interface InputSource {
  /** Merge this source's contribution into `state`. Called once per frame. */
  contribute(state: InputState): void;
  /** Clear per-frame edge/delta values after the frame consumed them. */
  endFrame(): void;
  dispose(): void;
}
