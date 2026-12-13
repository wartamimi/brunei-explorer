import { defineConfig, devices } from '@playwright/test';

const chromePath = process.env.CHROME_PATH; // optional: use a system Chrome instead of Playwright's bundled browser

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    launchOptions: {
      ...(chromePath ? { executablePath: chromePath } : {}),
      // Headless CI has no GPU: use SwiftShader so WebGL 2 is available.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  projects: [
    {
      // Android phone held in landscape (primary gameplay orientation).
      name: 'android-landscape',
      use: { ...devices['Pixel 7 landscape'] },
      grepInvert: /@portrait/,
    },
    {
      name: 'android-portrait',
      use: { ...devices['Pixel 7'] },
      grep: /@portrait/,
    },
  ],
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
