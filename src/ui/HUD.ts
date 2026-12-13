import { el } from './dom';

export interface HudStats {
  fps: number;
  frameMs: number;
  renderScale: number;
  quality: string;
  drawCalls: number;
  triangles: number;
}

/** In-game overlay: pause button, coordinates, perf stats, interact prompt, toasts, info panel. */
export class HUD {
  readonly root: HTMLDivElement;
  private readonly stats: HTMLDivElement;
  private readonly coords: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly toastBox: HTMLDivElement;
  private readonly info: HTMLDivElement;
  private readonly infoTitle: HTMLHeadingElement;
  private readonly infoBody: HTMLParagraphElement;
  private readonly pauseMenu: HTMLDivElement;
  private readonly banner: HTMLDivElement;
  private readonly bannerTitle: HTMLDivElement;
  private readonly bannerSub: HTMLDivElement;
  private readonly nav: HTMLDivElement;
  private readonly navArrow: HTMLDivElement;
  private readonly navText: HTMLDivElement;
  private readonly clock: HTMLDivElement;
  readonly corner: HTMLDivElement;
  private bannerTimer = 0;
  onPhoto?: () => void;
  onMap?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onSettings?: () => void;
  onQuit?: () => void;
  onSave?: () => void;
  private toastTimer = 0;

  constructor(parent: HTMLElement) {
    const pauseBtn = el('button', { className: 'hud-btn pause-btn', text: 'II', testid: 'btn-pause', attrs: { 'aria-label': 'Jeda' } });
    pauseBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.onPause?.();
    });
    this.stats = el('div', { className: 'hud-stats', testid: 'hud-stats' });
    this.coords = el('div', { className: 'hud-coords', testid: 'hud-coords' });
    this.prompt = el('div', { className: 'hud-prompt', testid: 'interact-prompt' });
    this.toastBox = el('div', { className: 'hud-toast', testid: 'toast' });
    this.infoTitle = el('h3');
    this.infoBody = el('p');
    const infoClose = el('button', { className: 'menu-btn', text: 'TUTUP', testid: 'btn-info-close' });
    infoClose.addEventListener('click', () => this.hideInfo());
    this.info = el('div', { className: 'hud-info panel', testid: 'info-panel' }, [this.infoTitle, this.infoBody, infoClose]);

    const resume = el('button', { className: 'menu-btn primary', text: 'SAMBUNG', testid: 'btn-pause-resume' });
    const save = el('button', { className: 'menu-btn', text: 'SIMPAN', testid: 'btn-pause-save' });
    const settings = el('button', { className: 'menu-btn', text: 'TETAPAN', testid: 'btn-pause-settings' });
    const quit = el('button', { className: 'menu-btn', text: 'MENU UTAMA', testid: 'btn-pause-quit' });
    resume.addEventListener('click', () => this.onResume?.());
    save.addEventListener('click', () => this.onSave?.());
    settings.addEventListener('click', () => this.onSettings?.());
    quit.addEventListener('click', () => this.onQuit?.());
    this.pauseMenu = el('div', { className: 'screen overlay pause-menu', testid: 'pause-menu' }, [
      el('div', { className: 'panel' }, [el('h2', { text: 'Dijeda' }), resume, save, settings, quit]),
    ]);

    this.bannerTitle = el('div', { className: 'banner-title' });
    this.bannerSub = el('div', { className: 'banner-sub' });
    this.banner = el('div', { className: 'hud-banner', testid: 'hud-banner' }, [this.bannerSub, this.bannerTitle]);
    this.navArrow = el('div', { className: 'nav-arrow', text: '▲' });
    this.navText = el('div', { className: 'nav-text' });
    this.nav = el('div', { className: 'hud-nav', testid: 'hud-nav' }, [this.navArrow, this.navText]);
    this.nav.hidden = true;
    this.clock = el('div', { className: 'hud-clock', testid: 'hud-clock' });
    const photoBtn = el('button', { className: 'hud-btn photo-btn', text: 'FOTO', testid: 'btn-photo', attrs: { 'aria-label': 'Mod foto' } });
    photoBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.onPhoto?.();
    });
    this.corner = el('div', { className: 'hud-corner' }, [this.clock]);

    this.root = el('div', { className: 'hud', testid: 'hud' }, [
      pauseBtn,
      photoBtn,
      this.stats,
      this.coords,
      this.corner,
      this.nav,
      this.banner,
      this.prompt,
      this.toastBox,
      this.info,
    ]);
    this.root.hidden = true;
    this.pauseMenu.hidden = true;
    this.prompt.hidden = true;
    this.info.hidden = true;
    this.stats.hidden = true;
    parent.append(this.root, this.pauseMenu);
  }

  show(): void {
    this.root.hidden = false;
  }
  hide(): void {
    this.root.hidden = true;
    this.pauseMenu.hidden = true;
  }
  showPause(v: boolean): void {
    this.pauseMenu.hidden = !v;
  }
  setStatsVisible(v: boolean): void {
    this.stats.hidden = !v;
  }

  setStats(s: HudStats): void {
    if (this.stats.hidden) return;
    this.stats.textContent = `${s.fps.toFixed(0)} FPS · ${s.frameMs.toFixed(1)} ms · ${s.quality.toUpperCase()} · skala ${(s.renderScale * 100).toFixed(0)}% · ${s.drawCalls} draw · ${(s.triangles / 1000).toFixed(0)}k tri`;
  }

  setCoords(x: number, y: number, z: number, label: string): void {
    this.coords.textContent = `${label} · X ${x.toFixed(1)}  Y ${y.toFixed(1)}  Z ${z.toFixed(1)}`;
  }

  setPrompt(text: string | null): void {
    this.prompt.hidden = text === null;
    if (text) this.prompt.textContent = text;
  }

  toast(text: string, ms = 2600): void {
    this.toastBox.textContent = text;
    this.toastBox.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastBox.classList.remove('visible'), ms);
  }

  /** Large transient banner (district entered, landmark discovered). */
  showBanner(title: string, sub: string, ms = 3500): void {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.banner.classList.add('visible');
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.banner.classList.remove('visible'), ms);
  }

  /** Destination guidance: arrow rotated relative to the camera view, plus text. */
  setNavigation(g: { relative: number; text: string } | null): void {
    this.nav.hidden = g === null;
    if (!g) return;
    this.navArrow.style.transform = `rotate(${g.relative}rad)`;
    this.navText.textContent = g.text;
  }

  setClock(text: string): void {
    this.clock.textContent = text;
  }

  showInfo(title: string, body: string): void {
    this.infoTitle.textContent = title;
    this.infoBody.textContent = body;
    this.info.hidden = false;
  }
  hideInfo(): void {
    this.info.hidden = true;
  }
  get infoOpen(): boolean {
    return !this.info.hidden;
  }
}
