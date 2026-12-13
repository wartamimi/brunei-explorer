import { GameConfig } from '../config/GameConfig';
import type { InputSource, InputState } from './InputState';

/** Desktop fallback / developer input: WASD + Shift + Space, mouse drag to look, wheel to zoom. */
export class KeyboardMouseInput implements InputSource {
  private readonly keys = new Set<string>();
  private readonly pressedThisFrame = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  private zoom = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;

  constructor(private readonly target: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    target.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    target.addEventListener('wheel', this.onWheel, { passive: true });
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.keys.has(e.code)) this.pressedThisFrame.add(e.code);
    this.keys.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };
  private onBlur = (): void => {
    this.keys.clear();
    this.dragging = false;
  };
  private onMouseDown = (e: MouseEvent): void => {
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  };
  private onMouseMove = (e: MouseEvent): void => {
    if (!this.dragging) return;
    this.lookX += e.clientX - this.lastX;
    this.lookY += e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  };
  private onMouseUp = (): void => {
    this.dragging = false;
  };
  private onWheel = (e: WheelEvent): void => {
    this.zoom += Math.sign(e.deltaY) * 0.6;
  };

  contribute(s: InputState): void {
    const k = this.keys;
    s.moveX += (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    s.moveY += (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    if (k.has('ShiftLeft') || k.has('ShiftRight')) s.run = true;
    if (this.pressedThisFrame.has('Space')) s.jumpPressed = true;
    if (this.pressedThisFrame.has('KeyE')) s.interactPressed = true;
    if (this.pressedThisFrame.has('KeyM')) s.mapPressed = true;
    if (this.pressedThisFrame.has('KeyC')) s.cameraPressed = true;
    const sens = GameConfig.camera.mouseSensitivity;
    s.lookYaw += this.lookX * sens;
    s.lookPitch += this.lookY * sens;
    s.zoom += this.zoom;
  }

  endFrame(): void {
    this.pressedThisFrame.clear();
    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 0;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.target.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.target.removeEventListener('wheel', this.onWheel);
  }
}
