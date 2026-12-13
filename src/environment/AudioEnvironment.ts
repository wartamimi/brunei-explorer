/**
 * Procedural ambient audio (no third-party sound files): rain hiss, wind, and a soft
 * night-insect chirp, synthesised with WebAudio. Starts only after a user gesture, as
 * mobile browsers require.
 */
export class AudioEnvironment {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private insectGain: GainNode | null = null;
  private insectLfo: OscillatorNode | null = null;
  enabled = true;
  volume = 0.6;

  /** Call from a user gesture handler. Safe to call repeatedly. */
  unlock(): void {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.build();
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
    } catch (e) {
      console.warn('[Audio] unavailable', e);
      this.enabled = false;
    }
  }

  private noiseBuffer(ctx: AudioContext, brown: boolean): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    return buf;
  }

  private loop(ctx: AudioContext, buf: AudioBuffer): AudioBufferSourceNode {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start();
    return s;
  }

  private build(): void {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) throw new Error('WebAudio unsupported');
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    // Rain: white noise, band-passed.
    const rain = this.loop(ctx, this.noiseBuffer(ctx, false));
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 0.5;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rain.connect(bp).connect(this.rainGain).connect(this.master);
    // Wind: brown noise, low-passed.
    const wind = this.loop(ctx, this.noiseBuffer(ctx, true));
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    wind.connect(lp).connect(this.windGain).connect(this.master);
    // Night insects: high sine amplitude-modulated by a fast LFO.
    const osc = ctx.createOscillator();
    osc.frequency.value = 4300;
    const am = ctx.createGain();
    am.gain.value = 0;
    this.insectLfo = ctx.createOscillator();
    this.insectLfo.frequency.value = 18;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.5;
    this.insectLfo.connect(lfoGain).connect(am.gain);
    this.insectGain = ctx.createGain();
    this.insectGain.gain.value = 0;
    osc.connect(am).connect(this.insectGain).connect(this.master);
    osc.start();
    this.insectLfo.start();
  }

  setEnabled(v: boolean): void {
    this.enabled = v;
    if (!this.ctx) {
      if (v) this.unlock();
      return;
    }
    if (v) void this.ctx.resume();
    else void this.ctx.suspend();
  }

  /** Update mix from weather/time; call a few times per second. */
  update(rain: number, night: number, nearWater: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    this.rainGain?.gain.setTargetAtTime(rain * 0.35, t, 0.5);
    this.windGain?.gain.setTargetAtTime(0.04 + rain * 0.08 + (nearWater ? 0.03 : 0), t, 0.8);
    this.insectGain?.gain.setTargetAtTime(night * (1 - rain) * 0.012, t, 1);
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  get state(): string {
    return this.ctx?.state ?? 'none';
  }
}
