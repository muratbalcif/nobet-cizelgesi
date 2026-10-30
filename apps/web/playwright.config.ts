import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test/e2e',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm run e2e:mock-api --workspace @nobet/web',
      url: 'http://127.0.0.1:3101/health',
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: '../../node_modules/.bin/next dev --hostname 127.0.0.1 --port 3100',
      url: 'http://127.0.0.1:3100',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        API_INTERNAL_BASE_URL: 'http://127.0.0.1:3101/v1',
        NEXT_PUBLIC_FIREBASE_AUTH_ENABLED: 'false',
        NEXT_DIST_DIR: '.next-e2e',
      },
    },
  ],
});
