import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { encrypt } from '../src/lib/whatsapp/encryption';

export const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } }
);

export interface Company {
  accountId: string;
  userId: string;
  email: string;
  password: string;
}

function must<T>({ data, error }: { data: T; error: unknown }): NonNullable<T> {
  if (error || data === null || data === undefined) {
    throw new Error(`Seed failed: ${JSON.stringify(error)}`);
  }
  return data;
}

/** A new owner; the signup trigger creates the account. */
export async function createCompany(): Promise<Company> {
  const email = `e2e-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'Empresa E2E' },
  });
  if (error) throw error;
  const userId = data.user.id;
  const profile = must(
    await admin.from('profiles').select('account_id').eq('user_id', userId).single()
  );
  return { accountId: profile.account_id, userId, email, password };
}

/** Connects a WhatsApp number and turns the bot on. Returns the number id. */
export async function connectBot({ accountId, userId }: Company): Promise<string> {
  const phoneNumberId = String(Date.now()) + String(Math.floor(Math.random() * 1000));
  must(
    await admin
      .from('whatsapp_config')
      .insert({
        account_id: accountId,
        user_id: userId,
        phone_number_id: phoneNumberId,
        access_token: encrypt('e2e-token'),
        status: 'connected',
        registered_at: new Date().toISOString(),
      })
      .select('id')
  );
  must(
    await admin
      .from('ai_configs')
      .insert({
        account_id: accountId,
        provider: 'openai',
        model: 'e2e-model',
        api_key: encrypt('e2e-key'),
        is_active: true,
        auto_reply_enabled: true,
      })
      .select('id')
  );
  return phoneNumberId;
}

/** Stores a small PDF in the company's private folder. Returns its path. */
export async function storeFile(accountId: string): Promise<string> {
  const path = `account-${accountId}/${randomUUID()}.pdf`;
  must(
    await admin.storage
      .from('flow-media')
      .upload(path, Buffer.from(`%PDF-1.4 ${accountId}`), { contentType: 'application/pdf' })
  );
  return path;
}

export async function login(page: Page, { email, password }: Omit<Company, 'accountId' | 'userId'>) {
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('button[type=submit]').click();
}

export async function loginAs(page: Page, company: Company) {
  await login(page, company);
  await expect(page).toHaveURL(/\/dashboard/);
}

/** Delivers a customer text the way Meta does. */
export async function customerSays(
  request: APIRequestContext,
  { phoneNumberId, from, text, secret = process.env.META_APP_SECRET! }:
    { phoneNumberId: string; from: string; text: string; secret?: string }
) {
  const body = JSON.stringify({
    entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: phoneNumberId, display_phone_number: '0' },
      contacts: [{ profile: { name: 'Cliente E2E' }, wa_id: from }],
      messages: [{
        id: `wamid.in-${randomUUID()}`,
        from,
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: 'text',
        text: { body: text },
      }],
    } }] }],
  });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return request.post('/api/whatsapp/webhook', {
    data: body,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${signature}` },
  });
}

interface MetaMessage {
  to?: string;
  type?: string;
  text?: { body: string };
  document?: { link: string; filename: string };
}

/** What the app sent to a customer through Meta, in order. */
export function sentTo(phone: string): MetaMessage[] {
  const outbox = process.env.E2E_OUTBOX!;
  if (!existsSync(outbox)) return [];
  return readFileSync(outbox, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { hostname: string; body: MetaMessage | null })
    .filter(({ hostname, body }) => hostname === 'graph.facebook.com' && body?.to === phone)
    .map(({ body }) => body!);
}
