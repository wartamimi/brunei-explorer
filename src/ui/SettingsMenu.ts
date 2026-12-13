import type { QualityLevel } from '../performance/QualityManager';
import type { Settings } from '../save/SaveManager';
import { el } from './dom';

export class SettingsMenu {
  readonly root: HTMLDivElement;
  private readonly qualityButtons = new Map<QualityLevel | 'auto', HTMLButtonElement>();
  private readonly sens: HTMLInputElement;
  private readonly sensValue: HTMLSpanElement;
  private readonly fps: HTMLInputElement;
  private readonly detected: HTMLDivElement;
  private readonly notice: HTMLDivElement;
  onChange?: (s: Settings) => void;
  onClose?: () => void;
  private settings: Settings;

  constructor(parent: HTMLElement, initial: Settings) {
    this.settings = { ...initial };
    const qRow = el('div', { className: 'seg', testid: 'quality-options' });
    const labels: [QualityLevel | 'auto', string][] = [
      ['auto', 'AUTO'],
      ['low', 'LOW'],
      ['medium', 'MEDIUM'],
      ['high', 'HIGH'],
    ];
    for (const [id, text] of labels) {
      const b = el('button', { className: 'seg-btn', text, testid: `quality-${id}` });
      b.addEventListener('click', () => {
        this.settings.quality = id;
        this.sync();
        this.emit();
      });
      this.qualityButtons.set(id, b);
      qRow.append(b);
    }
    this.sens = el('input', { attrs: { type: 'range', min: '0.3', max: '2.5', step: '0.1' }, testid: 'sensitivity' });
    this.sensValue = el('span', { className: 'range-value' });
    this.sens.addEventListener('input', () => {
      this.settings.cameraSensitivity = Number(this.sens.value);
      this.sync();
      this.emit();
    });
    this.fps = el('input', { attrs: { type: 'checkbox' }, testid: 'show-fps' });
    this.fps.addEventListener('change', () => {
      this.settings.showFps = this.fps.checked;
      this.emit();
    });
    this.detected = el('div', { className: 'settings-hint', testid: 'detected-quality' });
    this.notice = el('div', { className: 'settings-hint warn' });
    const close = el('button', { className: 'menu-btn primary', text: 'TUTUP', testid: 'btn-settings-close' });
    close.addEventListener('click', () => this.onClose?.());

    this.root = el('div', { className: 'screen overlay settings-menu', testid: 'settings-menu' }, [
      el('div', { className: 'panel' }, [
        el('h2', { text: 'Tetapan' }),
        el('label', { className: 'field-label', text: 'Kualiti grafik' }),
        qRow,
        this.detected,
        this.notice,
        el('label', { className: 'field-label' }, ['Sensitiviti kamera ', this.sensValue]),
        this.sens,
        el('label', { className: 'field-row' }, [this.fps, ' Tunjuk FPS dan statistik prestasi']),
        close,
      ]),
    ]);
    this.root.hidden = true;
    parent.appendChild(this.root);
    this.sync();
  }

  setDetected(level: QualityLevel, gpu: string): void {
    this.detected.textContent = `Auto dikesan: ${level.toUpperCase()} · GPU: ${gpu}`;
  }

  setNotice(text: string): void {
    this.notice.textContent = text;
  }

  private sync(): void {
    for (const [id, b] of this.qualityButtons) b.classList.toggle('active', id === this.settings.quality);
    this.sens.value = String(this.settings.cameraSensitivity);
    this.sensValue.textContent = `${this.settings.cameraSensitivity.toFixed(1)}×`;
    this.fps.checked = this.settings.showFps;
  }

  private emit(): void {
    this.onChange?.({ ...this.settings });
  }

  open(current: Settings): void {
    this.settings = { ...current };
    this.sync();
    this.root.hidden = false;
  }

  close(): void {
    this.root.hidden = true;
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }
}
