import { defineConfig, devices } from '@playwright/test';

// The same core specs in Firefox and WebKit, run locally with `npm run test:engines`.
const PORT = Number(process.env.E2E_PORT ?? 4310);

export default defineConfig({
  testDir: '.',
  testMatch: /(flow|no-network|privacy|layout)\.spec\.ts/,
  workers: 1,
  timeout: 120_000,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}/`, serviceWorkers: 'block' },
  projects: [
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 412, height: 839 },
        hasTouch: false,
      },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'], viewport: { width: 412, height: 839 } },
    },
  ],
  webServer: {
    cwd: '..',
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
