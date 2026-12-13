import { GameConfig } from '../config/GameConfig';
import { el } from './dom';

export interface MainMenuHandlers {
  onPlay(): void;
  onResume(): void;
  onSettings(): void;
}

export class MainMenu {
  readonly root: HTMLDivElement;
  private readonly resumeBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, h: MainMenuHandlers) {
    const play = el('button', { className: 'menu-btn primary', text: 'MULA MAIN', testid: 'btn-play' });
    this.resumeBtn = el('button', { className: 'menu-btn', text: 'SAMBUNG', testid: 'btn-resume' });
    const settings = el('button', { className: 'menu-btn', text: 'TETAPAN', testid: 'btn-settings' });
    play.addEventListener('click', () => h.onPlay());
    this.resumeBtn.addEventListener('click', () => h.onResume());
    settings.addEventListener('click', () => h.onSettings());
    this.resumeBtn.hidden = true;

    this.root = el('div', { className: 'screen main-menu', testid: 'main-menu' }, [
      el('div', { className: 'menu-backdrop' }),
      el('div', { className: 'menu-panel' }, [
        el('div', { className: 'menu-kicker', text: 'Brunei Darussalam' }),
        el('h1', { className: 'menu-title', text: 'BRUNEI EXPLORER' }),
        el('div', { className: 'menu-sub', text: `Web Edition · Prototaip ${GameConfig.version}` }),
        el('div', { className: 'menu-buttons' }, [play, this.resumeBtn, settings]),
        el('p', {
          className: 'menu-note',
          text: 'Terokai Brunei Darussalam: empat daerah dibina daripada data OpenStreetMap dan ketinggian Copernicus. Temui mercu tanda, gunakan peta dan perjalanan pantas.',
        }),
      ]),
      el('div', { className: 'rotate-hint', text: 'Pusingkan telefon ke landscape untuk pengalaman terbaik ⟳' }),
    ]);
    parent.appendChild(this.root);
  }

  setResumeAvailable(v: boolean): void {
    this.resumeBtn.hidden = !v;
  }

  show(): void {
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }
}
