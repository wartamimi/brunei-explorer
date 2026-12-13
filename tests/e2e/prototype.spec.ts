import { expect, test } from '@playwright/test';
import { Touch, collectErrors, debug, startGame } from './helpers';

/** Milestone 1 tests run in the sandbox test area, not the streamed Brunei world. */
const TEST_WORLD = '?world=test';

/**
 * Milestone 1 acceptance tests (spec section 20), run in Chrome with Android (Pixel 7)
 * device emulation and real CDP touch events. This is emulation, not a physical device.
 */

test.describe('Milestone 1: playable prototype', () => {
  test('main menu -> loading -> 3D world with visible player, no console errors', async ({ page }) => {
    const errors = collectErrors(page);
    await startGame(page, TEST_WORLD);
    const d = await debug(page);
    expect(d.phase).toBe('playing');
    expect(d.player).not.toBeNull();
    expect(d.player!.grounded).toBe(true);
    expect(d.drawCalls).toBeGreaterThan(5);
    expect(d.capabilities?.webgl2).toBe(true);
    await expect(page.getByTestId('mobile-controls')).toBeVisible();
    for (const id of ['btn-run', 'btn-jump', 'btn-interact', 'btn-map', 'btn-camera']) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    // Let it run a moment, then make sure nothing fatal was logged.
    await page.waitForTimeout(1500);
    expect((await debug(page)).steps).toBeGreaterThan(30);
    expect(errors).toEqual([]);
  });

  test('joystick walks the player forward relative to the camera; RUN makes it faster', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    const touch = await Touch.create(page);
    const vp = page.viewportSize()!;
    const jx = vp.width * 0.15;
    const jy = vp.height * 0.7;
    const before = (await debug(page)).player!;

    // Push joystick fully up (forward) and hold.
    await touch.drag(1, jx, jy, jx, jy - 80, 6, false);
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.motion === 'walk');
    await page.waitForTimeout(1200);
    const walking = (await debug(page)).player!;
    expect(walking.z).toBeLessThan(before.z - 0.5); // camera faces north (-Z) at spawn
    expect(Math.abs(walking.x - before.x)).toBeLessThan(0.5);
    expect(walking.speed).toBeGreaterThan(1.5);
    expect(walking.speed).toBeLessThan(3);

    // Toggle RUN with a second finger while still holding the joystick.
    const run = (await page.getByTestId('btn-run').boundingBox())!;
    await touch.down(3, run.x + run.width / 2, run.y + run.height / 2);
    await touch.up(3);
    // Speed ramps up with acceleration; wait until it is clearly above walking speed.
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.speed > 5.5);
    expect((await debug(page)).player!.motion).toBe('run');
    await expect(page.getByTestId('btn-run')).toHaveClass(/active/);

    // Releasing the joystick stops the player promptly (not by running into the world edge).
    await touch.up(1);
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.motion === 'idle', null, { timeout: 3000 });
    expect((await debug(page)).player!.z).toBeGreaterThan(-60);
  });

  test('JUMP lifts the player off the ground and lands again', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    await page.getByTestId('btn-jump').tap();
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.y > 0.5, null, { timeout: 5000 });
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.grounded, null, { timeout: 5000 });
  });

  test('dragging on the right side rotates the camera, and it keeps following the player', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    const touch = await Touch.create(page);
    const vp = page.viewportSize()!;
    const yaw0 = (await debug(page)).camera!.yaw;
    await touch.drag(2, vp.width * 0.6, vp.height * 0.4, vp.width * 0.6 + 200, vp.height * 0.4, 10);
    await page.waitForTimeout(200);
    const yaw1 = (await debug(page)).camera!.yaw;
    expect(Math.abs(yaw1 - yaw0)).toBeGreaterThan(0.5);

    // Joystick forward now moves the player in the new camera direction.
    const p0 = (await debug(page)).player!;
    await touch.drag(1, vp.width * 0.15, vp.height * 0.7, vp.width * 0.15, vp.height * 0.7 - 80, 5, false);
    await page.waitForTimeout(1200);
    await touch.up(1);
    const p1 = (await debug(page)).player!;
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const expectedX = -Math.sin(yaw1);
    const expectedZ = -Math.cos(yaw1);
    const len = Math.hypot(dx, dz);
    expect(len).toBeGreaterThan(0.5);
    expect((dx * expectedX + dz * expectedZ) / len).toBeGreaterThan(0.9);

    // Camera stays near the player
    const d = await debug(page);
    const dist = Math.hypot(d.camera!.x - d.player!.x, d.camera!.z - d.player!.z);
    expect(dist).toBeLessThan(10);
  });

  test('simultaneous joystick + camera drag (multi-touch)', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    const touch = await Touch.create(page);
    const vp = page.viewportSize()!;
    const yaw0 = (await debug(page)).camera!.yaw;
    await touch.down(1, vp.width * 0.15, vp.height * 0.7);
    await touch.move(1, vp.width * 0.15, vp.height * 0.7 - 80);
    await touch.down(2, vp.width * 0.65, vp.height * 0.3);
    for (let i = 1; i <= 10; i++) await touch.move(2, vp.width * 0.65 - i * 15, vp.height * 0.3);
    await page.waitForTimeout(500);
    const d = await debug(page);
    expect(d.player!.motion).toMatch(/walk|run/);
    expect(Math.abs(d.camera!.yaw - yaw0)).toBeGreaterThan(0.3);
    // Lifting the camera finger must not release the joystick finger.
    await touch.up(2);
    await page.waitForTimeout(300);
    expect((await debug(page)).player!.motion).toMatch(/walk|run/);
    await touch.up(1);
    await page.waitForFunction(() => window.__BRUNEI__!.debug().player!.motion === 'idle', null, { timeout: 3000 });
  });

  test('camera does not clip through walls in a narrow corridor', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    // Corridor between walls at x 27.75..28.25 and 31.25..31.75 (inner gap 28.25..31.25)
    await page.evaluate(() => window.__BRUNEI__!.teleport(29.75, 0, 22, Math.PI));
    await page.waitForTimeout(400);
    const touch = await Touch.create(page);
    const vp = page.viewportSize()!;
    // Rotate camera ~90 degrees so it would swing into the wall.
    await touch.drag(2, vp.width * 0.6, vp.height * 0.4, vp.width * 0.6 + 290, vp.height * 0.4, 12);
    await page.waitForTimeout(600);
    const d = await debug(page);
    expect(Math.abs(Math.sin(d.camera!.yaw))).toBeGreaterThan(0.7); // camera now to the side
    expect(d.camera!.x).toBeGreaterThan(28.25);
    expect(d.camera!.x).toBeLessThan(31.25);
    expect(d.camera!.distance).toBeLessThan(2.5); // boom was shortened
  });

  test('CAM button cycles zoom; INTERACT opens the info panel near the kiosk', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    const d0 = (await debug(page)).camera!.distance;
    await page.getByTestId('btn-camera').tap();
    await page.waitForTimeout(1500);
    expect(Math.abs((await debug(page)).camera!.distance - d0)).toBeGreaterThan(1);

    await page.evaluate(() => window.__BRUNEI__!.teleport(6, 0, 19.5, Math.PI));
    await expect(page.getByTestId('interact-prompt')).toBeVisible();
    await expect(page.getByTestId('btn-interact')).toHaveClass(/available/);
    await page.getByTestId('btn-interact').tap();
    await expect(page.getByTestId('info-panel')).toBeVisible();
    await page.getByTestId('btn-info-close').tap();
    await expect(page.getByTestId('info-panel')).toBeHidden();
  });

  test('graphics quality presets apply at runtime', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    await page.getByTestId('btn-pause').tap();
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await page.getByTestId('btn-pause-settings').tap();
    await expect(page.getByTestId('settings-menu')).toBeVisible();
    await expect(page.getByTestId('detected-quality')).toContainText('Auto dikesan');

    await page.getByTestId('quality-high').tap();
    let d = await debug(page);
    expect(d.quality).toBe('high');
    expect(d.shadows).toBe(true);

    await page.getByTestId('quality-low').tap();
    d = await debug(page);
    expect(d.quality).toBe('low');
    expect(d.shadows).toBe(false);
    expect(d.pixelRatio).toBeLessThanOrEqual(1);

    await page.getByTestId('show-fps').check();
    await page.getByTestId('btn-settings-close').tap();
    await page.getByTestId('btn-pause-resume').tap();
    await expect(page.getByTestId('hud-stats')).toBeVisible();
    await expect(page.getByTestId('hud-stats')).toContainText('FPS');

    // Medium renders too (physical sky + shadows path)
    await page.getByTestId('btn-pause').tap();
    await page.getByTestId('btn-pause-settings').tap();
    await page.getByTestId('quality-medium').tap();
    await page.getByTestId('btn-settings-close').tap();
    await page.getByTestId('btn-pause-resume').tap();
    await page.waitForTimeout(800);
    expect((await debug(page)).phase).toBe('playing');
  });

  test('recovers from a missing character model (asset error recovery)', async ({ page }) => {
    const errors = collectErrors(page);
    await startGame(page, `${TEST_WORLD}&assetTest=missing`);
    const d = await debug(page);
    expect(d.assetErrors).toBeGreaterThanOrEqual(1);
    expect(d.usingFallbackCharacter).toBe(true);
    await expect(page.getByTestId('toast')).toContainText('watak ganti');
    // Only the expected 404 for the missing file may appear.
    expect(errors.filter((e) => !/404|Failed to load resource/.test(e))).toEqual([]);
  });

  test('save, quit to menu and resume restores position (IndexedDB)', async ({ page }) => {
    await startGame(page, TEST_WORLD);
    await page.evaluate(() => window.__BRUNEI__!.teleport(-3, 0, 5, 0));
    await page.waitForTimeout(300);
    await page.getByTestId('btn-pause').tap();
    await page.getByTestId('btn-pause-save').tap();
    await expect(page.getByTestId('toast')).toContainText('disimpan');
    await page.getByTestId('btn-pause-quit').tap();
    await expect(page.getByTestId('main-menu')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('btn-resume')).toBeVisible();
    await page.getByTestId('btn-resume').tap();
    await page.waitForFunction(() => window.__BRUNEI__?.debug().ready === true, null, { timeout: 60_000 });
    const p = (await debug(page)).player!;
    expect(p.x).toBeCloseTo(-3, 0);
    expect(p.z).toBeCloseTo(5, 0);
  });
});

test('portrait orientation still loads and shows controls @portrait', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(`/${TEST_WORLD}`);
  await expect(page.getByText('Pusingkan telefon')).toBeVisible();
  await page.getByTestId('btn-play').tap();
  await page.waitForFunction(() => window.__BRUNEI__?.debug().ready === true, null, { timeout: 60_000 });
  await expect(page.getByTestId('btn-jump')).toBeVisible();
  await expect(page.getByTestId('btn-jump')).toBeInViewport();
  expect(errors).toEqual([]);
});
