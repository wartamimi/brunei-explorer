import type { WeatherKind } from '../environment/WeatherManager';
import { formatClock } from '../environment/DayNightManager';
import { el } from './dom';

export interface PhotoSettings {
  hours: number;
  fov: number;
  exposure: number;
  weather: WeatherKind;
}

/**
 * Photo mode (Phase 6): freezes gameplay, hides the HUD, lets the player orbit the camera,
 * change time of day / weather / zoom / exposure and save a PNG.
 */
export class PhotoMode {
  readonly root: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly hours: HTMLInputElement;
  private readonly hoursValue: HTMLSpanElement;
  private readonly fov: HTMLInputElement;
  private readonly exposure: HTMLInputElement;
  private readonly weatherBtns = new Map<WeatherKind, HTMLButtonElement>();
  private settings: PhotoSettings = { hours: 12, fov: 60, exposure: 1, weather: 'clear' };
  private drag: { id: number; x: number; y: number } | null = null;
  onChange: ((s: PhotoSettings) => void) | null = null;
  onOrbit: ((dx: number, dy: number) => void) | null = null;
  onCapture: (() => void) | null = null;
  onExit: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.hours = el('input', { attrs: { type: 'range', min: '0', max: '23.9', step: '0.1' }, testid: 'photo-time' });
    this.hoursValue = el('span', { className: 'range-value' });
    this.fov = el('input', { attrs: { type: 'range', min: '25', max: '90', step: '1' }, testid: 'photo-fov' });
    this.exposure = el('input', { attrs: { type: 'range', min: '0.5', max: '1.8', step: '0.05' }, testid: 'photo-exposure' });
    for (const input of [this.hours, this.fov, this.exposure]) input.addEventListener('input', () => this.read());
    const seg = el('div', { className: 'seg' });
    for (const [k, label] of [
      ['clear', 'CERAH'],
      ['cloudy', 'MENDUNG'],
      ['rain', 'HUJAN'],
    ] as [WeatherKind, string][]) {
      const b = el('button', { className: 'seg-btn', text: label, testid: `photo-weather-${k}` });
      b.addEventListener('click', () => {
        this.settings.weather = k;
        this.sync();
        this.onChange?.({ ...this.settings });
      });
      this.weatherBtns.set(k, b);
      seg.append(b);
    }
    const capture = el('button', { className: 'menu-btn primary', text: 'AMBIL GAMBAR', testid: 'btn-photo-capture' });
    const hide = el('button', { className: 'menu-btn', text: 'SEMBUNYI PANEL', testid: 'btn-photo-hide' });
    const exit = el('button', { className: 'menu-btn', text: 'KELUAR', testid: 'btn-photo-exit' });
    capture.addEventListener('click', () => this.onCapture?.());
    hide.addEventListener('click', () => {
      this.panel.hidden = true;
    });
    exit.addEventListener('click', () => this.onExit?.());
    this.panel = el('div', { className: 'photo-panel panel', testid: 'photo-panel' }, [
      el('h2', { text: 'Mod Foto' }),
      el('label', { className: 'field-label' }, ['Masa ', this.hoursValue]),
      this.hours,
      el('label', { className: 'field-label', text: 'Zum (FOV)' }),
      this.fov,
      el('label', { className: 'field-label', text: 'Kecerahan' }),
      this.exposure,
      el('label', { className: 'field-label', text: 'Cuaca' }),
      seg,
      el('div', { className: 'settings-hint', text: 'Seret skrin untuk memusingkan kamera. Ketik skrin untuk menunjukkan panel semula.' }),
      capture,
      hide,
      exit,
    ]);
    this.root = el('div', { className: 'photo-mode', testid: 'photo-mode' }, [this.panel]);
    this.root.hidden = true;
    this.root.addEventListener('pointerdown', (e) => {
      if (e.target !== this.root) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.root.setPointerCapture(e.pointerId);
    });
    this.root.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      this.onOrbit?.(e.clientX - this.drag.x, e.clientY - this.drag.y);
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    });
    const end = (e: PointerEvent): void => {
      if (this.drag && e.pointerId === this.drag.id) {
        this.drag = null;
        if (this.panel.hidden) this.panel.hidden = false;
      }
    };
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
    parent.appendChild(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(s: PhotoSettings): void {
    this.settings = { ...s };
    this.sync();
    this.panel.hidden = false;
    this.root.hidden = false;
  }

  close(): void {
    this.root.hidden = true;
  }

  /** Hide/show the panel without leaving photo mode (used while capturing). */
  setPanelVisible(v: boolean): void {
    this.panel.hidden = !v;
  }

  private read(): void {
    this.settings.hours = Number(this.hours.value);
    this.settings.fov = Number(this.fov.value);
    this.settings.exposure = Number(this.exposure.value);
    this.sync();
    this.onChange?.({ ...this.settings });
  }

  private sync(): void {
    this.hours.value = String(this.settings.hours);
    this.hoursValue.textContent = formatClock(this.settings.hours);
    this.fov.value = String(this.settings.fov);
    this.exposure.value = String(this.settings.exposure);
    for (const [k, b] of this.weatherBtns) b.classList.toggle('active', k === this.settings.weather);
  }
}
