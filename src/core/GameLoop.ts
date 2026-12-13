/**
 * requestAnimationFrame loop with clamped delta and fixed-size physics sub-steps.
 * Pauses automatically when the tab is hidden (saves battery on Android).
 */
export interface LoopCallbacks {
  /** Once per rendered frame before any fixed steps (sample input here). */
  preUpdate?(dt: number): void;
  /** Fixed-step simulation (seconds). */
  fixedUpdate(dt: number): void;
  /** Once per rendered frame with the real (clamped) frame delta. */
  frame(dt: number): void;
}

export const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.1;
const MAX_SUBSTEPS = 5;

export class GameLoop {
  private rafId = 0;
  private last = 0;
  private accumulator = 0;
  private running = false;
  /** Number of fixed steps run since start (handy for tests). */
  steps = 0;

  constructor(private readonly cb: LoopCallbacks) {
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  get isRunning(): boolean {
    return this.running;
  }

  private onVisibility = (): void => {
    // Reset timing after the tab returns so we don't simulate a huge delta.
    if (!document.hidden) this.last = performance.now();
  };

  /** Advance simulation deterministically (used by automated tests / photo mode). */
  advance(seconds: number): void {
    this.cb.preUpdate?.(seconds);
    let remaining = seconds;
    while (remaining > 1e-9) {
      const dt = Math.min(FIXED_DT, remaining);
      this.cb.fixedUpdate(dt);
      this.steps++;
      remaining -= dt;
    }
    this.cb.frame(Math.min(seconds, MAX_FRAME_DT));
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.accumulator += dt;
    this.cb.preUpdate?.(dt);
    let n = 0;
    while (this.accumulator >= FIXED_DT && n < MAX_SUBSTEPS) {
      this.cb.fixedUpdate(FIXED_DT);
      this.steps++;
      this.accumulator -= FIXED_DT;
      n++;
    }
    if (n === MAX_SUBSTEPS) this.accumulator = 0; // drop backlog on slow devices
    this.cb.frame(dt);
  };

  dispose(): void {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}
