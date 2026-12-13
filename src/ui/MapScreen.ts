import { formatDistance } from '../navigation/NavigationManager';
import type { LandmarkData } from '../world/ChunkTypes';
import { el } from './dom';
import { MapRenderer, type MapMarker, type MapView } from './MapRenderer';

export interface MapContext {
  player: { x: number; z: number; facing: number };
  landmarks: readonly LandmarkData[];
  discovered: ReadonlySet<string>;
  destinationId: string | null;
  collection: number;
  exploration: number;
  districtName: (id: string) => string;
}

const MIN_SCALE = 0.0025; // whole country visible
const MAX_SCALE = 2.5;

/**
 * Full-screen interactive map (Phase 6): pan, pinch/wheel zoom, landmark markers,
 * destination selection, fast travel to discovered landmarks, discovery log and data
 * attribution.
 */
export class MapScreen {
  readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly side: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private readonly meta: HTMLParagraphElement;
  private readonly desc: HTMLParagraphElement;
  private readonly btnDest: HTMLButtonElement;
  private readonly btnTravel: HTMLButtonElement;
  private readonly btnClear: HTMLButtonElement;
  private readonly progress: HTMLDivElement;
  private readonly log: HTMLDivElement;
  private readonly view: MapView = { cx: 0, cz: 0, scale: 0.02 };
  private ctxData: MapContext | null = null;
  private selected: string | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private downAt: { x: number; y: number } | null = null;
  private raf = 0;
  onClose: (() => void) | null = null;
  onSetDestination: ((l: LandmarkData) => void) | null = null;
  onClearDestination: (() => void) | null = null;
  onFastTravel: ((l: LandmarkData) => void) | null = null;

  constructor(
    parent: HTMLElement,
    private readonly renderer: MapRenderer,
    attribution: string[],
  ) {
    this.canvas = el('canvas', { className: 'map-canvas', testid: 'map-canvas' });
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
    const close = el('button', { className: 'menu-btn map-close', text: 'TUTUP', testid: 'btn-map-close' });
    close.addEventListener('click', () => this.onClose?.());
    const zin = el('button', { className: 'map-zoom', text: '+', testid: 'btn-map-zoom-in' });
    const zout = el('button', { className: 'map-zoom', text: '−', testid: 'btn-map-zoom-out' });
    const me = el('button', { className: 'map-zoom', text: '◎', testid: 'btn-map-center', attrs: { 'aria-label': 'Lokasi saya' } });
    zin.addEventListener('click', () => this.zoom(1.6));
    zout.addEventListener('click', () => this.zoom(1 / 1.6));
    me.addEventListener('click', () => this.centerOnPlayer());
    this.title = el('h3', { text: 'Peta Brunei' });
    this.meta = el('p', { className: 'map-meta' });
    this.desc = el('p', { className: 'map-desc', text: 'Ketik penanda untuk melihat mercu tanda.' });
    this.btnDest = el('button', { className: 'menu-btn', text: 'TETAPKAN DESTINASI', testid: 'btn-map-destination' });
    this.btnTravel = el('button', { className: 'menu-btn primary', text: 'PERJALANAN PANTAS', testid: 'btn-map-travel' });
    this.btnClear = el('button', { className: 'menu-btn', text: 'BATAL DESTINASI', testid: 'btn-map-clear' });
    this.btnDest.addEventListener('click', () => {
      const l = this.selectedLandmark();
      if (l) this.onSetDestination?.(l);
      this.refreshSide();
    });
    this.btnTravel.addEventListener('click', () => {
      const l = this.selectedLandmark();
      if (l) this.onFastTravel?.(l);
    });
    this.btnClear.addEventListener('click', () => {
      this.onClearDestination?.();
      this.refreshSide();
    });
    this.progress = el('div', { className: 'map-progress', testid: 'map-progress' });
    this.log = el('div', { className: 'map-log', testid: 'discovery-log' });
    this.side = el('div', { className: 'map-side panel' }, [
      this.title,
      this.meta,
      this.desc,
      this.btnDest,
      this.btnTravel,
      this.btnClear,
      this.progress,
      el('h4', { text: 'Log Penemuan' }),
      this.log,
    ]);
    const attr = el('div', { className: 'map-attrib', testid: 'map-attribution', text: attribution.join(' · ') });
    this.root = el('div', { className: 'screen map-screen', testid: 'map-screen' }, [
      this.canvas,
      el('div', { className: 'map-tools' }, [zin, zout, me]),
      this.side,
      close,
      attr,
    ]);
    this.root.hidden = true;
    parent.appendChild(this.root);
    this.bindPointer();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(ctx: MapContext): void {
    this.ctxData = ctx;
    this.root.hidden = false;
    this.view.scale = Math.max(this.view.scale, 0.02);
    this.centerOnPlayer();
    this.refreshSide();
    this.loop();
  }

  close(): void {
    this.root.hidden = true;
    cancelAnimationFrame(this.raf);
  }

  /** Update dynamic data (e.g. after a discovery) while open. */
  update(ctx: MapContext): void {
    this.ctxData = ctx;
    this.refreshSide();
  }

  select(id: string | null): void {
    this.selected = id;
    this.refreshSide();
  }

  private selectedLandmark(): LandmarkData | null {
    return this.ctxData?.landmarks.find((l) => l.id === this.selected) ?? null;
  }

  centerOnPlayer(): void {
    if (!this.ctxData) return;
    this.view.cx = this.ctxData.player.x;
    this.view.cz = this.ctxData.player.z;
  }

  private zoom(f: number, sx?: number, sy?: number): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const px = sx ?? w / 2;
    const py = sy ?? h / 2;
    const [wx, wz] = this.renderer.toWorld(this.view, w, h, px, py);
    this.view.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.view.scale * f));
    // keep the point under the cursor fixed
    const [nx, nz] = this.renderer.toWorld(this.view, w, h, px, py);
    this.view.cx += wx - nx;
    this.view.cz += wz - nz;
  }

  private markers(): MapMarker[] {
    const c = this.ctxData;
    if (!c) return [];
    return c.landmarks.map((l) => ({ id: l.id, x: l.x!, z: l.z!, label: l.name, discovered: c.discovered.has(l.id), kind: l.kind }));
  }

  private bindPointer(): void {
    const cv = this.canvas;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (this.pointers.size === 1) this.downAt = { x: e.offsetX, y: e.offsetY };
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        this.downAt = null;
      }
    });
    cv.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.offsetX - p.x;
      const dy = e.offsetY - p.y;
      p.x = e.offsetX;
      p.y = e.offsetY;
      if (this.pointers.size === 1) {
        this.view.cx -= dx / this.view.scale;
        this.view.cz -= dy / this.view.scale;
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (this.pinchDist > 0) this.zoom(d / this.pinchDist, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        this.pinchDist = d;
      }
    });
    const up = (e: PointerEvent): void => {
      const start = this.downAt;
      this.pointers.delete(e.pointerId);
      if (start && this.pointers.size === 0 && Math.hypot(e.offsetX - start.x, e.offsetY - start.y) < 8) this.tap(e.offsetX, e.offsetY);
      if (this.pointers.size === 0) this.downAt = null;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', (e) => this.pointers.delete(e.pointerId));
    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(e.deltaY < 0 ? 1.25 : 0.8, e.offsetX, e.offsetY);
      },
      { passive: false },
    );
  }

  private tap(sx: number, sy: number): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    let best: string | null = null;
    let bestD = 26;
    for (const m of this.markers()) {
      const [mx, my] = this.renderer.toScreen(this.view, w, h, m.x, m.z);
      const d = Math.hypot(mx - sx, my - sy);
      if (d < bestD) {
        bestD = d;
        best = m.id;
      }
    }
    this.select(best);
  }

  private refreshSide(): void {
    const c = this.ctxData;
    if (!c) return;
    const l = this.selectedLandmark();
    const known = l ? c.discovered.has(l.id) : false;
    if (l) {
      const dist = Math.hypot(l.x! - c.player.x, l.z! - c.player.z);
      this.title.textContent = known ? l.name : 'Mercu tanda belum ditemui';
      this.meta.textContent = `${c.districtName(l.district)} · ${formatDistance(dist)} dari anda`;
      this.desc.textContent = known ? l.description : 'Pergi ke lokasi ini untuk menemuinya dan membuka perjalanan pantas.';
    } else {
      this.title.textContent = 'Peta Brunei';
      this.meta.textContent = '';
      this.desc.textContent = 'Ketik penanda untuk melihat mercu tanda.';
    }
    this.btnDest.hidden = !l || c.destinationId === l.id;
    this.btnTravel.hidden = !l || !known;
    this.btnClear.hidden = c.destinationId === null;
    this.progress.textContent = `Mercu tanda ditemui: ${c.discovered.size}/${c.landmarks.length} (${Math.round(c.collection * 100)}%) · Kawasan diterokai: ${(c.exploration * 100).toFixed(1)}%`;
    this.log.replaceChildren(
      ...c.landmarks.map((lm) => {
        const d = c.discovered.has(lm.id);
        const row = el('button', { className: `map-log-row${d ? ' found' : ''}`, text: d ? `✓ ${lm.name}` : `• ??? (${c.districtName(lm.district)})` });
        row.addEventListener('click', () => {
          this.select(lm.id);
          this.view.cx = lm.x!;
          this.view.cz = lm.z!;
          this.view.scale = Math.max(this.view.scale, 0.05);
        });
        return row;
      }),
    );
  }

  private loop = (): void => {
    if (this.root.hidden) return;
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(): void {
    const c = this.ctxData;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.renderer.draw(ctx, w, h, this.view, { labels: true, minor: true });
    if (!c) return;
    const dest = this.selectedDest();
    if (dest) this.renderer.drawRoute(ctx, w, h, this.view, c.player.x, c.player.z, dest.x!, dest.z!);
    this.renderer.drawMarkers(ctx, w, h, this.view, this.markers(), this.selected, true);
    this.renderer.drawPlayer(ctx, w, h, this.view, c.player.x, c.player.z, c.player.facing);
    // scale bar
    const target = 120 / this.view.scale;
    const pow = 10 ** Math.floor(Math.log10(target));
    const nice = [1, 2, 5, 10].map((k) => k * pow).filter((v) => v <= target).pop() ?? pow;
    const px = nice * this.view.scale;
    const bx = w * 0.42 - px / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(bx - 8, h - 54, px + 16, 24);
    ctx.fillStyle = '#fff';
    ctx.fillRect(bx, h - 40, px, 3);
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(formatDistance(nice), bx, h - 44);
  }

  private selectedDest(): LandmarkData | null {
    const c = this.ctxData;
    if (!c?.destinationId) return null;
    return c.landmarks.find((l) => l.id === c.destinationId) ?? null;
  }
}
