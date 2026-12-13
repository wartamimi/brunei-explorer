import { createInputState, type InputSource, type InputState } from './InputState';

/** Aggregates every registered InputSource into one InputState per frame. */
export class InputManager {
  readonly state: InputState = createInputState();
  private readonly sources: InputSource[] = [];
  enabled = true;

  add(source: InputSource): void {
    this.sources.push(source);
  }

  /** Build this frame's snapshot. */
  update(): InputState {
    const s = this.state;
    s.moveX = 0;
    s.moveY = 0;
    s.lookYaw = 0;
    s.lookPitch = 0;
    s.zoom = 0;
    s.run = false;
    s.jumpPressed = false;
    s.interactPressed = false;
    s.mapPressed = false;
    s.cameraPressed = false;
    if (!this.enabled) {
      for (const src of this.sources) src.endFrame();
      return s;
    }
    for (const src of this.sources) src.contribute(s);
    // Clamp combined movement to unit length so keyboard + joystick can't exceed full speed.
    const len = Math.hypot(s.moveX, s.moveY);
    if (len > 1) {
      s.moveX /= len;
      s.moveY /= len;
    }
    return s;
  }

  endFrame(): void {
    for (const src of this.sources) src.endFrame();
  }

  dispose(): void {
    for (const src of this.sources) src.dispose();
    this.sources.length = 0;
  }
}
