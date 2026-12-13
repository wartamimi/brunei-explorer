import { el } from './dom';

export class LoadingScreen {
  readonly root: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly label: HTMLDivElement;
  private readonly tip: HTMLDivElement;
  private readonly errorBox: HTMLDivElement;
  private readonly retryBtn: HTMLButtonElement;
  onRetry?: () => void;

  private static readonly TIPS = [
    'Tip: seret di sebelah kanan skrin untuk memusingkan kamera.',
    'Tip: tekan RUN sekali untuk berlari, tekan lagi untuk berjalan.',
    'Tip: cubit dengan dua jari di sebelah kanan untuk zoom kamera.',
    'Tip: tetapan grafik LOW sesuai untuk telefon lama.',
  ];

  constructor(parent: HTMLElement) {
    this.bar = el('div', { className: 'loading-bar-fill', testid: 'loading-bar' });
    this.label = el('div', { className: 'loading-label', text: 'Memuatkan…' });
    this.tip = el('div', { className: 'loading-tip' });
    this.retryBtn = el('button', { className: 'menu-btn primary', text: 'CUBA LAGI', testid: 'btn-retry' });
    this.retryBtn.addEventListener('click', () => this.onRetry?.());
    this.errorBox = el('div', { className: 'loading-error', testid: 'loading-error' });
    const errWrap = el('div', { className: 'loading-error-wrap' }, [this.errorBox, this.retryBtn]);
    errWrap.hidden = true;
    this.root = el('div', { className: 'screen loading-screen', testid: 'loading-screen' }, [
      el('div', { className: 'loading-inner' }, [
        el('div', { className: 'loading-title', text: 'BRUNEI EXPLORER' }),
        el('div', { className: 'loading-bar' }, [this.bar]),
        this.label,
        this.tip,
        errWrap,
      ]),
    ]);
    this.root.hidden = true;
    parent.appendChild(this.root);
  }

  show(): void {
    this.root.hidden = false;
    this.setProgress(0, 'Memuatkan…');
    (this.errorBox.parentElement as HTMLElement).hidden = true;
    this.tip.textContent = LoadingScreen.TIPS[Math.floor(Math.random() * LoadingScreen.TIPS.length)] ?? '';
  }

  setProgress(p: number, label: string): void {
    this.bar.style.width = `${Math.round(Math.min(1, Math.max(0, p)) * 100)}%`;
    this.label.textContent = label;
  }

  showError(message: string): void {
    this.errorBox.textContent = message;
    (this.errorBox.parentElement as HTMLElement).hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }
}
