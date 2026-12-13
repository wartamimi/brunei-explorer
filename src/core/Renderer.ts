import * as THREE from 'three';
import type { QualitySettings } from '../performance/QualityManager';

export class WebGL2UnavailableError extends Error {
  constructor() {
    super('WebGL 2 is not available on this device/browser.');
  }
}

export function isWebGL2Available(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

/**
 * Owns the WebGLRenderer. Render resolution = min(devicePixelRatio, preset cap) * dynamic
 * scale, so the render target is capped independently of screen resolution (spec 16).
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  private quality: QualitySettings;
  private renderScale = 1;
  private antialias: boolean;
  onContextLost?: () => void;
  onContextRestored?: () => void;

  constructor(
    readonly canvas: HTMLCanvasElement,
    quality: QualitySettings,
  ) {
    if (!isWebGL2Available()) throw new WebGL2UnavailableError();
    this.quality = quality;
    this.antialias = quality.antialias;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality.antialias,
      powerPreference: 'high-performance',
      stencil: false,
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.applyQuality(quality);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.onContextLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => this.onContextRestored?.());
  }

  /** Antialias can only be chosen at context creation; report if a reload is needed. */
  needsReloadFor(q: QualitySettings): boolean {
    return q.antialias !== this.antialias;
  }

  applyQuality(q: QualitySettings): void {
    this.quality = q;
    const r = this.renderer;
    r.shadowMap.enabled = q.shadows;
    r.shadowMap.type = q.softShadows ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    r.shadowMap.needsUpdate = true;
    this.updateSize();
  }

  setRenderScale(scale: number): void {
    this.renderScale = scale;
    this.updateSize();
  }

  get pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio) * this.renderScale;
  }

  updateSize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
  }

  get size(): { width: number; height: number } {
    return { width: this.canvas.clientWidth || window.innerWidth, height: this.canvas.clientHeight || window.innerHeight };
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.render(scene, camera);
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
