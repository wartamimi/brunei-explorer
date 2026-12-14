import './styles/main.css';
import { Game } from './core/Game';
import { Diagnostics } from './core/Diagnostics';

Diagnostics.install();

function fatal(message: string): void {
  const ui = document.getElementById('ui-root');
  if (ui) ui.innerHTML = `<div class="screen fatal"><div class="panel"><h2>Ralat</h2><p>${message}</p></div></div>`;
  Diagnostics.add(`Fatal: ${message}`);
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game-canvas');
  const ui = document.getElementById('ui-root');
  if (!(canvas instanceof HTMLCanvasElement) || !ui) {
    fatal('Elemen halaman tidak ditemui.');
    return;
  }
  const game = new Game(canvas, ui);
  await game.init();
  (window as unknown as { __BRUNEI_BOOTED__?: boolean }).__BRUNEI_BOOTED__ = true;
}

window.addEventListener('unhandledrejection', (e) => console.error('[unhandledrejection]', e.reason));
boot().catch((err: unknown) => {
  console.error(err);
  fatal(err instanceof Error ? err.message : String(err));
});
