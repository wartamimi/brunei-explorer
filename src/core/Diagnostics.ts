import type * as THREE from 'three';

/**
 * On-device diagnostics. Real phones have no dev tools at hand, so script errors and GPU
 * shader failures are collected here and shown in a small on-screen panel (tap to hide).
 * `?debug=1` also shows the GPU name. Shader failures are reported to listeners so broken
 * materials can fall back to plain ones instead of leaving the screen blank.
 */
export interface ShaderFailure {
  cacheKey: string;
  log: string;
}

class DiagnosticsImpl {
  private readonly lines: string[] = [];
  private panel: HTMLDivElement | null = null;
  private readonly always = typeof location !== 'undefined' && /[?&]debug=1/.test(location.search);
  readonly shaderFailures: ShaderFailure[] = [];
  private readonly listeners: ((f: ShaderFailure) => void)[] = [];
  gpu = '';

  install(): void {
    window.addEventListener('error', (e) => this.add(`JS: ${e.message} @ ${e.filename?.split('/').pop() ?? ''}:${e.lineno}`));
    window.addEventListener('unhandledrejection', (e) => this.add(`Promise: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`));
  }

  attachRenderer(r: THREE.WebGLRenderer): void {
    const gl = r.getContext();
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      this.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    } catch {
      this.gpu = 'unknown';
    }
    if (this.always) this.add(`GPU: ${this.gpu}`);
    r.debug.onShaderError = (g, program, vs, fs) => {
      const progs = (r.info.programs ?? []) as unknown as { program: WebGLProgram; cacheKey: string }[];
      const key = progs.find((p) => p.program === program)?.cacheKey ?? '?';
      const log = [g.getProgramInfoLog(program), g.getShaderInfoLog(vs), g.getShaderInfoLog(fs)]
        .map((s) => (s ?? '').trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 400);
      const failure = { cacheKey: key, log };
      this.shaderFailures.push(failure);
      const tag = /world-[a-z0-9-]+/.exec(key)?.[0] ?? key.slice(0, 40);
      this.add(`Shader ${tag}: ${log}`);
      console.error('[Diagnostics] shader failed', tag, log);
      for (const l of this.listeners) l(failure);
    };
  }

  onShaderFailure(fn: (f: ShaderFailure) => void): void {
    this.listeners.push(fn);
  }

  add(line: string): void {
    this.lines.push(line);
    if (this.lines.length > 8) this.lines.shift();
    this.render();
  }

  private render(): void {
    if (typeof document === 'undefined') return;
    if (!this.panel) {
      const p = document.createElement('div');
      p.className = 'diag-panel';
      p.dataset['testid'] = 'diag-panel';
      p.addEventListener('click', () => p.remove());
      this.panel = p;
    }
    if (!this.panel.isConnected) document.body.appendChild(this.panel);
    const gpu = this.gpu && !this.always ? `\nGPU: ${this.gpu}` : '';
    this.panel.textContent = `Diagnostik (ketik untuk tutup)\n${this.lines.join('\n')}${gpu}`;
  }
}

export const Diagnostics = new DiagnosticsImpl();
