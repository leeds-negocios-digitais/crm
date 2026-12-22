import { defineConfig, devices } from '@playwright/test';
import { loadE2eEnv } from './e2e/env';

loadE2eEnv();

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/artifacts',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    // NEXT_PUBLIC_* is inlined at build time, so the build runs with the same env.
    command:
      'npm run build && NODE_OPTIONS="--import ./e2e/external-services.mjs" npx next start -p 3100',
    url: 'http://localhost:3100/login',
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
