import { el } from './dom';
import { MapRenderer, type MapMarker } from './MapRenderer';

/** Small north-up minimap in the HUD corner (radius ~350 m around the player). */
export class MiniMap {
  readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private timer = 0;
  onTap: (() => void) | null = null;
  scale = 0.16; // px per metre

  constructor(
    parent: HTMLElement,
    private readonly renderer: MapRenderer,
  ) {
    this.canvas = el('canvas', { className: 'minimap-canvas' });
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
    this.root = el('div', { className: 'minimap', testid: 'minimap' }, [this.canvas, el('div', { className: 'minimap-n', text: 'U' })]);
    this.root.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.onTap?.();
    });
    parent.appendChild(this.root);
  }

  setVisible(v: boolean): void {
    this.root.hidden = !v;
  }

  update(dt: number, x: number, z: number, facing: number, markers: MapMarker[], dest: { x: number; z: number } | null): void {
    this.timer -= dt;
    if (this.timer > 0 || this.root.hidden) return;
    this.timer = 0.2;
    const size = this.canvas.clientWidth || 120;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(size * dpr)) {
      this.canvas.width = this.canvas.height = Math.round(size * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const v = { cx: x, cz: z, scale: this.scale };
    this.renderer.draw(ctx, size, size, v, { labels: false, minor: true });
    if (dest) {
      // clamp the destination direction to the minimap edge
      const dx = dest.x - x;
      const dz = dest.z - z;
      const d = Math.hypot(dx, dz) * this.scale;
      const r = size / 2 - 8;
      const k = d > r ? r / d : 1;
      this.renderer.drawRoute(ctx, size, size, v, x, z, x + dx * k, z + dz * k);
    }
    this.renderer.drawMarkers(ctx, size, size, v, markers, null, false);
    this.renderer.drawPlayer(ctx, size, size, v, x, z, facing);
  }
}
