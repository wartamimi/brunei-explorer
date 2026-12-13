import { expect, type CDPSession, type Page } from '@playwright/test';
import type { DebugState } from '../../src/core/Game';

declare global {
  interface Window {
    __BRUNEI__?: {
      debug(): DebugState;
      advance(s: number): void;
      teleport(x: number, y: number, z: number, facing?: number): void;
    };
  }
}

export async function debug(page: Page): Promise<DebugState> {
  return page.evaluate(() => window.__BRUNEI__!.debug());
}

/** Collects console errors / page errors so tests can assert none are fatal. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

export async function startGame(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await expect(page.getByTestId('main-menu')).toBeVisible();
  await page.getByTestId('btn-play').tap();
  await page.waitForFunction(() => window.__BRUNEI__?.debug().ready === true, null, { timeout: 60_000 });
  await expect(page.getByTestId('hud')).toBeVisible();
}

/**
 * Real multi-touch through the Chrome DevTools Protocol, so the game receives genuine
 * touch-generated pointer events (same path as a finger on an Android screen).
 */
export class Touch {
  private constructor(private readonly cdp: CDPSession) {}

  static async create(page: Page): Promise<Touch> {
    return new Touch(await page.context().newCDPSession(page));
  }

  private active = new Map<number, { x: number; y: number }>();

  private async send(type: 'touchStart' | 'touchMove'): Promise<void> {
    const touchPoints = [...this.active.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y, radiusX: 4, radiusY: 4, force: 1 }));
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  }

  async down(id: number, x: number, y: number): Promise<void> {
    this.active.set(id, { x, y });
    await this.send('touchStart');
  }

  async move(id: number, x: number, y: number): Promise<void> {
    this.active.set(id, { x, y });
    await this.send('touchMove');
  }

  /** Lift one finger; the others stay down. CDP's touchEnd ends exactly the points listed. */
  async up(id: number): Promise<void> {
    const p = this.active.get(id);
    if (!p) return;
    this.active.delete(id);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ id, x: p.x, y: p.y }] });
  }

  /** Drag a finger in `steps` moves. */
  async drag(id: number, x0: number, y0: number, x1: number, y1: number, steps = 10, release = true): Promise<void> {
    await this.down(id, x0, y0);
    for (let i = 1; i <= steps; i++) await this.move(id, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    if (release) await this.up(id);
  }
}
