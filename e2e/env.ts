import { execFileSync } from 'node:child_process';
import path from 'node:path';

const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];

/** Refuses anything but the disposable local Supabase: these tests write
 *  with the service role, and `.env.local` usually points at a real project. */
export function assertLocal(url: string): string {
  if (!LOCAL_HOSTS.includes(new URL(url).hostname)) {
    throw new Error(`E2E tests only run against a local Supabase, got ${url}`);
  }
  return url;
}

function localSupabase(): Record<string, string> {
  const output = execFileSync('npx', ['--yes', 'supabase@2.113.0', 'status', '-o', 'env'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return Object.fromEntries(
    [...output.matchAll(/^([A-Z_]+)="(.*)"$/gm)].map(([, key, value]) => [key, value])
  );
}

/** Every variable the app reads from `.env.local` is set here, because Next
 *  fills in from that file whatever the process does not define. */
function buildEnv(): Record<string, string> {
  const supabase = localSupabase();
  return {
    E2E_READY: '1',
    E2E_OUTBOX: path.resolve('test-results/outbox.jsonl'),
    NEXT_PUBLIC_SUPABASE_URL: assertLocal(supabase.API_URL),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: supabase.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: supabase.SERVICE_ROLE_KEY,
    SUPABASE_DB_URL: supabase.DB_URL,
    ENCRYPTION_KEY: '0'.repeat(64),
    META_APP_SECRET: 'e2e-meta-app-secret',
    NEXT_PUBLIC_SITE_URL: 'http://localhost:3100',
    NEXT_PUBLIC_APP_LOCALE: 'pt',
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    SENTRY_DSN: '',
  };
}

/** Playwright loads the config in every worker; only the first load asks the CLI. */
export function loadE2eEnv(): void {
  if (!process.env.E2E_READY) Object.assign(process.env, buildEnv());
  assertLocal(process.env.NEXT_PUBLIC_SUPABASE_URL!);
}
