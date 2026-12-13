import { GameConfig } from '../config/GameConfig';
import type { InputSource, InputState } from '../input/InputState';

type ButtonId = 'run' | 'jump' | 'interact' | 'map' | 'camera';

/**
 * Android touch controls (spec 2.1):
 *  - floating virtual joystick on the left half
 *  - drag anywhere on the right half to rotate the camera, two-finger pinch to zoom
 *  - RUN (toggle), JUMP, INTERACT, MAP, CAMERA buttons
 *
 * Uses Pointer Events so each finger is tracked independently (multi-touch).
 */
export class MobileControls implements InputSource {
  readonly root: HTMLDivElement;
  private readonly joyBase: HTMLDivElement;
  private readonly joyKnob: HTMLDivElement;
  private readonly buttons = new Map<ButtonId, HTMLButtonElement>();

  private joyPointer: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyX = 0;
  private joyY = 0;
  private readonly joyRadius = 56;

  private readonly lookPointers = new Map<number, { x: number; y: number }>();
  private lookDX = 0;
  private lookDY = 0;
  private pinchDist = 0;
  private zoomDelta = 0;

  private runToggled = false;
  private readonly pressed = new Set<ButtonId>();
  sensitivity = 1;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mobile-controls';
    this.root.dataset.testid = 'mobile-controls';

    const leftZone = document.createElement('div');
    leftZone.className = 'touch-zone touch-zone-left';
    leftZone.dataset.testid = 'joystick-zone';
    const rightZone = document.createElement('div');
    rightZone.className = 'touch-zone touch-zone-right';
    rightZone.dataset.testid = 'camera-zone';

    this.joyBase = document.createElement('div');
    this.joyBase.className = 'joystick-base';
    this.joyKnob = document.createElement('div');
    this.joyKnob.className = 'joystick-knob';
    this.joyBase.appendChild(this.joyKnob);
    leftZone.appendChild(this.joyBase);

    const btnWrap = document.createElement('div');
    btnWrap.className = 'action-buttons';
    const mk = (id: ButtonId, label: string): void => {
      const b = document.createElement('button');
      b.className = `action-btn action-btn-${id}`;
      b.textContent = label;
      b.dataset.testid = `btn-${id}`;
      b.setAttribute('aria-label', label);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.pressed.add(id);
        if (id === 'run') {
          this.runToggled = !this.runToggled;
          b.classList.toggle('active', this.runToggled);
        }
        b.classList.add('down');
      });
      const up = (): void => b.classList.remove('down');
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
      this.buttons.set(id, b);
      btnWrap.appendChild(b);
    };
    mk('camera', 'CAM');
    mk('map', 'MAP');
    mk('interact', 'INTERACT');
    mk('run', 'RUN');
    mk('jump', 'JUMP');

    this.root.append(leftZone, rightZone, btnWrap);
    parent.appendChild(this.root);
    this.resetJoystickVisual();

    leftZone.addEventListener('pointerdown', this.onJoyDown);
    leftZone.addEventListener('pointermove', this.onJoyMove);
    leftZone.addEventListener('pointerup', this.onJoyUp);
    leftZone.addEventListener('pointercancel', this.onJoyUp);
    leftZone.addEventListener('lostpointercapture', this.onJoyUp);
    rightZone.addEventListener('pointerdown', this.onLookDown);
    rightZone.addEventListener('pointermove', this.onLookMove);
    rightZone.addEventListener('pointerup', this.onLookUp);
    rightZone.addEventListener('pointercancel', this.onLookUp);
    rightZone.addEventListener('lostpointercapture', this.onLookUp);
    // If the page loses focus mid-touch (notification shade, app switch), release everything.
    window.addEventListener('blur', this.releaseAll);
    // Block browser gestures (scroll, double-tap zoom, context menu) on the game surface.
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setInteractAvailable(available: boolean): void {
    this.buttons.get('interact')?.classList.toggle('available', available);
  }

  get isRunToggled(): boolean {
    return this.runToggled;
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  // ---- Joystick -----------------------------------------------------------
  private onJoyDown = (e: PointerEvent): void => {
    if (this.joyPointer !== null) return;
    e.preventDefault();
    this.joyPointer = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.joyOriginX = e.clientX;
    this.joyOriginY = e.clientY;
    this.joyBase.style.left = `${e.clientX - rect.left}px`;
    this.joyBase.style.top = `${e.clientY - rect.top}px`;
    this.joyBase.classList.add('active');
    this.updateJoy(e.clientX, e.clientY);
  };
  private onJoyMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.joyPointer) return;
    e.preventDefault();
    this.updateJoy(e.clientX, e.clientY);
  };
  private onJoyUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.joyPointer) return;
    this.joyPointer = null;
    this.joyX = 0;
    this.joyY = 0;
    this.resetJoystickVisual();
  };
  private updateJoy(px: number, py: number): void {
    let dx = px - this.joyOriginX;
    let dy = py - this.joyOriginY;
    const len = Math.hypot(dx, dy);
    if (len > this.joyRadius) {
      dx = (dx / len) * this.joyRadius;
      dy = (dy / len) * this.joyRadius;
    }
    this.joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    // Small dead zone, then rescale to 0..1
    const dead = 0.12;
    const m = Math.min(len / this.joyRadius, 1);
    const scaled = m < dead ? 0 : (m - dead) / (1 - dead);
    const nx = len > 0 ? dx / Math.hypot(dx, dy) : 0;
    const ny = len > 0 ? dy / Math.hypot(dx, dy) : 0;
    this.joyX = nx * scaled;
    this.joyY = -ny * scaled; // screen up = forward
  }
  private resetJoystickVisual(): void {
    this.joyBase.classList.remove('active');
    this.joyBase.style.left = '';
    this.joyBase.style.top = '';
    this.joyKnob.style.transform = 'translate(-50%, -50%)';
  }

  // ---- Camera drag / pinch -----------------------------------------------
  private onLookDown = (e: PointerEvent): void => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.lookPointers.size === 2) this.pinchDist = this.currentPinch();
  };
  private onLookMove = (e: PointerEvent): void => {
    const p = this.lookPointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (this.lookPointers.size === 1) {
      this.lookDX += e.clientX - p.x;
      this.lookDY += e.clientY - p.y;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.lookPointers.size === 2) {
      const d = this.currentPinch();
      this.zoomDelta += (this.pinchDist - d) * 0.02;
      this.pinchDist = d;
    }
  };
  private onLookUp = (e: PointerEvent): void => {
    this.lookPointers.delete(e.pointerId);
  };
  private currentPinch(): number {
    const pts = [...this.lookPointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
  }

  private releaseAll = (): void => {
    this.joyPointer = null;
    this.joyX = 0;
    this.joyY = 0;
    this.lookPointers.clear();
    this.resetJoystickVisual();
  };

  // ---- InputSource --------------------------------------------------------
  contribute(s: InputState): void {
    s.moveX += this.joyX;
    s.moveY += this.joyY;
    const sens = GameConfig.camera.touchSensitivity * this.sensitivity;
    s.lookYaw += this.lookDX * sens;
    s.lookPitch += this.lookDY * sens;
    s.zoom += this.zoomDelta;
    if (this.runToggled) s.run = true;
    if (this.pressed.has('jump')) s.jumpPressed = true;
    if (this.pressed.has('interact')) s.interactPressed = true;
    if (this.pressed.has('map')) s.mapPressed = true;
    if (this.pressed.has('camera')) s.cameraPressed = true;
  }

  endFrame(): void {
    this.lookDX = 0;
    this.lookDY = 0;
    this.zoomDelta = 0;
    this.pressed.clear();
  }

  dispose(): void {
    window.removeEventListener('blur', this.releaseAll);
    this.root.remove();
  }
}
