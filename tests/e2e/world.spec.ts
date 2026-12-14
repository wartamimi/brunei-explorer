import { expect, test, type Page } from '@playwright/test';
import { Touch, collectErrors, debug, startGame } from './helpers';

/**
 * Phases 3-6 acceptance tests in the streamed Brunei world (default URL), run in Chrome
 * with Pixel 7 emulation and CDP touch. This is emulation, not a physical Android device.
 */

const travel = async (page: Page, id: string): Promise<void> => {
  expect(await page.evaluate((i) => window.__BRUNEI__!.fastTravel(i), id)).toBe(true);
  await page.waitForFunction(() => !window.__BRUNEI__!.debug().travelling, null, { timeout: 90_000 });
};

const distTo = async (page: Page, id: string): Promise<number> => {
  const [d, lms] = await Promise.all([debug(page), page.evaluate(() => window.__BRUNEI__!.landmarks())]);
  const l = lms.find((x) => x.id === id)!;
  return Math.hypot(l.x - d.player!.x, l.z - d.player!.z);
};

test.describe('Phase 3-4: Bandar Seri Begawan and world streaming', () => {
  test('spawns in Bandar Seri Begawan on loaded ground, without console errors', async ({ page }) => {
    const errors = collectErrors(page);
    await startGame(page);
    const d = await debug(page);
    expect(d.world).toBe('brunei');
    expect(d.district).toBe('brunei-muara');
    expect(d.player!.grounded).toBe(true);
    // Spawn is the verified road point near Masjid Omar Ali Saifuddien (world.json).
    expect(Math.hypot(d.player!.x + 204.4, d.player!.z - 17)).toBeLessThan(1);
    expect(d.streaming!.loaded).toBeGreaterThanOrEqual(4);
    expect(d.streaming!.errors).toBe(0);
    // Sentinel-2 ground colour images stream in with the chunks
    await expect.poll(async () => (await debug(page)).streaming!.satellite, { timeout: 15000 }).toBeGreaterThanOrEqual(4);
    expect(await distTo(page, 'omar-ali-saifuddien-mosque')).toBeLessThan(150);
    await expect(page.getByTestId('minimap')).toBeVisible();
    await expect(page.getByTestId('hud-clock')).toContainText(':');
    expect(errors).toEqual([]);
  });

  test('walking on real terrain keeps the player grounded and moving', async ({ page }) => {
    await startGame(page);
    const touch = await Touch.create(page);
    const vp = page.viewportSize()!;
    const before = (await debug(page)).player!;
    await touch.drag(1, vp.width * 0.15, vp.height * 0.7, vp.width * 0.15, vp.height * 0.7 - 80, 6, false);
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.motion === 'walk');
    // Poll instead of a fixed wait: on slow CI renderers the fixed-step simulation runs
    // behind wall-clock time, so the distance covered in a fixed 2.5 s varies.
    await page.waitForFunction(
      ([bx, bz]) => {
        const p = window.__BRUNEI__!.debug().player!;
        return Math.hypot(p.x - bx, p.z - bz) > 3;
      },
      [before.x, before.z] as const,
      { timeout: 15_000 },
    );
    const after = (await debug(page)).player!;
    await touch.up(1);
    expect(after.grounded).toBe(true);
    expect(after.y).toBeGreaterThan(-1);
  });

  test('buildings block the player (landmark footprint collision)', async ({ page }) => {
    await startGame(page);
    await travel(page, 'jame-asr-mosque');
    const start = await distTo(page, 'jame-asr-mosque');
    const touch = await Touch.create(page);
    const vp = page.viewportSize()!;
    // The arrival point faces the mosque: run straight at it for a while.
    await touch.drag(1, vp.width * 0.15, vp.height * 0.7, vp.width * 0.15, vp.height * 0.7 - 80, 6, false);
    const run = (await page.getByTestId('btn-run').boundingBox())!;
    await touch.down(3, run.x + run.width / 2, run.y + run.height / 2);
    await touch.up(3);
    await page.waitForTimeout(9000);
    const end = await distTo(page, 'jame-asr-mosque');
    await touch.up(1);
    expect(end).toBeLessThan(start); // we did move toward it
    expect(end).toBeGreaterThan(25); // but could not walk into the prayer hall
  });

  test('fast travel streams a distant district and unloads the old area', async ({ page }) => {
    await startGame(page);
    await travel(page, 'kuala-belait');
    const d = await debug(page);
    expect(d.district).toBe('belait');
    expect(d.player!.grounded).toBe(true);
    expect(await distTo(page, 'kuala-belait')).toBeLessThan(300);
    // Memory stays bounded: only chunks around the new position remain.
    expect(d.streaming!.loaded).toBeLessThan(60);
    await expect(page.getByTestId('hud-coords')).toContainText('Belait');
  });

  test('a failing chunk request is retried without breaking the game', async ({ page }) => {
    const errors = collectErrors(page);
    let hits = 0;
    await page.route('**/world/chunks/-2_0.json', (route) => {
      hits++;
      return route.fulfill({ status: 500, body: 'boom' });
    });
    await startGame(page);
    await page.waitForFunction(() => window.__BRUNEI__!.debug().streaming!.errors >= 2, null, { timeout: 20_000 });
    const d = await debug(page);
    expect(d.phase).toBe('playing');
    expect(hits).toBeGreaterThanOrEqual(2); // backoff retry happened
    expect(errors.filter((e) => !/500|Failed to load resource/.test(e))).toEqual([]);
  });
});

test.describe('Phase 5-6: districts, discovery, map, navigation, environment', () => {
  test('discovering a landmark shows a banner and persists through save + resume', async ({ page }) => {
    await startGame(page);
    await travel(page, 'kampong-ayer');
    await page.waitForFunction(() => window.__BRUNEI__!.debug().discovered.includes('kampong-ayer'));
    await expect(page.getByTestId('hud-banner')).toContainText('Kampong Ayer');
    const d = await debug(page);
    expect(d.collection).toBeGreaterThan(0);
    // Kampong Ayer arrival is on a boardwalk or land, never under water.
    expect(d.player!.y).toBeGreaterThan(-0.3);

    await page.getByTestId('btn-pause').tap();
    await page.getByTestId('btn-pause-save').tap();
    await expect(page.getByTestId('toast')).toContainText('disimpan');
    await page.getByTestId('btn-pause-quit').tap();
    await page.reload();
    await page.getByTestId('btn-resume').tap();
    await page.waitForFunction(() => window.__BRUNEI__?.debug().ready === true, null, { timeout: 90_000 });
    const r = await debug(page);
    expect(r.discovered).toContain('kampong-ayer');
    expect(await distTo(page, 'kampong-ayer')).toBeLessThan(200);
  });

  test('map opens with markers and attribution; destination drives the HUD guidance', async ({ page }) => {
    await startGame(page);
    await page.getByTestId('btn-map').tap();
    await expect(page.getByTestId('map-screen')).toBeVisible();
    await expect(page.getByTestId('map-attribution')).toContainText('OpenStreetMap');
    await expect(page.getByTestId('map-progress')).toContainText('/');
    await page.getByTestId('discovery-log').getByRole('button').nth(3).tap();
    await page.getByTestId('btn-map-destination').tap();
    expect((await debug(page)).destination).not.toBeNull();
    await page.getByTestId('btn-map-close').tap();
    await expect(page.getByTestId('map-screen')).toBeHidden();
    await expect(page.getByTestId('hud-nav')).toBeVisible();
    await expect(page.getByTestId('hud-nav')).toContainText(/m|km/);
  });

  test('fast travel from the map is locked until a landmark is discovered', async ({ page }) => {
    await startGame(page);
    await page.getByTestId('btn-map').tap();
    // First log row is the discovered spawn city; find an undiscovered one.
    await page.getByTestId('discovery-log').getByRole('button', { name: /\?\?\?/ }).first().tap();
    await expect(page.getByTestId('btn-map-travel')).toBeHidden();
    await page.getByTestId('discovery-log').getByRole('button', { name: /Bandar Seri Begawan/ }).tap();
    await expect(page.getByTestId('btn-map-travel')).toBeVisible();
  });

  test('time of day and weather change lighting state and rain', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => {
      window.__BRUNEI__!.setTime(21);
      window.__BRUNEI__!.setWeather('rain');
      window.__BRUNEI__!.advance(0.2);
    });
    await page.waitForTimeout(600);
    const d = await debug(page);
    expect(d.hours).toBeGreaterThan(20.9);
    expect(d.weather).toBe('rain');
    expect(d.rain).toBeGreaterThan(0.9);
    await expect(page.getByTestId('hud-clock')).toContainText('Hujan');
  });

  test('photo mode hides the HUD, captures a PNG and returns to play', async ({ page }) => {
    await startGame(page);
    await page.getByTestId('btn-photo').tap();
    await expect(page.getByTestId('photo-panel')).toBeVisible();
    await expect(page.getByTestId('hud')).toBeHidden();
    expect((await debug(page)).photoMode).toBe(true);
    const download = page.waitForEvent('download');
    await page.getByTestId('btn-photo-capture').tap();
    expect((await download).suggestedFilename()).toMatch(/^brunei-explorer-.*\.png$/);
    await page.getByTestId('btn-photo-exit').tap();
    await expect(page.getByTestId('hud')).toBeVisible();
    expect((await debug(page)).photoMode).toBe(false);
  });

  test('pedestrians appear around the city', async ({ page }) => {
    await startGame(page);
    await page.waitForFunction(() => window.__BRUNEI__!.debug().npcs > 0, null, { timeout: 15_000 });
  });

  test('new settings (weather, time, minimap) apply and persist', async ({ page }) => {
    await startGame(page);
    await page.getByTestId('btn-pause').tap();
    await page.getByTestId('btn-pause-settings').tap();
    await page.getByTestId('weather-cloudy').tap();
    await page.getByTestId('time-paused').tap();
    await page.getByTestId('show-minimap').uncheck();
    await page.getByTestId('btn-settings-close').tap();
    await page.getByTestId('btn-pause-resume').tap();
    await expect(page.getByTestId('minimap')).toBeHidden();
    expect((await debug(page)).weather).toBe('cloudy');
    const h0 = (await debug(page)).hours;
    await page.waitForTimeout(1500);
    expect((await debug(page)).hours).toBeCloseTo(h0, 5);
  });
});
