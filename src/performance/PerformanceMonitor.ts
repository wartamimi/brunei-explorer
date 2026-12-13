/**
 * Rolling FPS measurement plus dynamic resolution scaling (spec 16).
 * Pure logic: the Renderer applies the returned scale.
 */
export class PerformanceMonitor {
  private readonly samples: number[] = [];
  private sampleIndex = 0;
  private readonly window: number;
  private sinceAdjust = 0;
  renderScale = 1;

  constructor(
    private targetFps: number,
    private lowFps: number,
    public minScale: number,
    windowSize = 60,
  ) {
    this.window = windowSize;
  }

  /** Record a frame time (seconds). Returns true when renderScale changed. */
  record(dt: number): boolean {
    if (dt <= 0 || dt > 0.5) return false; // ignore tab-switch spikes
    if (this.samples.length < this.window) this.samples.push(dt);
    else this.samples[this.sampleIndex] = dt;
    this.sampleIndex = (this.sampleIndex + 1) % this.window;
    this.sinceAdjust += dt;
    if (this.samples.length < this.window || this.sinceAdjust < 1.0) return false;
    this.sinceAdjust = 0;
    const fps = this.fps;
    let next = this.renderScale;
    if (fps < this.lowFps) next -= 0.1;
    else if (fps < this.targetFps) next -= 0.05;
    else if (fps > this.targetFps + 12) next += 0.05;
    next = Math.min(1, Math.max(this.minScale, Math.round(next * 100) / 100));
    if (next !== this.renderScale) {
      this.renderScale = next;
      return true;
    }
    return false;
  }

  get fps(): number {
    if (this.samples.length === 0) return 0;
    let sum = 0;
    for (const s of this.samples) sum += s;
    return this.samples.length / sum;
  }

  get frameTimeMs(): number {
    const f = this.fps;
    return f > 0 ? 1000 / f : 0;
  }

  reset(minScale?: number): void {
    this.samples.length = 0;
    this.sampleIndex = 0;
    this.sinceAdjust = 0;
    this.renderScale = 1;
    if (minScale !== undefined) this.minScale = minScale;
  }
}
