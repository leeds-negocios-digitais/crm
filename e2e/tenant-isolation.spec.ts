import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { admin, createCompany, loginAs, storeFile } from './helpers';

test('a company cannot open the files of another one', async ({ page }) => {
  const [mine, other] = await Promise.all([createCompany(), createCompany()]);
  const [myFile, otherFile] = await Promise.all([
    storeFile(mine.accountId),
    storeFile(other.accountId),
  ]);
  await loginAs(page, mine);
  const status = async (path: string) =>
    (await page.request.get(`/api/media/flow-media/${path}`)).status();

  expect(await status(myFile)).toBe(200);
  expect(await status(otherFile)).toBe(404);
  // Escaping from my own folder with an encoded "..".
  for (const up of ['%252e%252e', '%25252e%25252e']) {
    expect(await status(`account-${mine.accountId}/${up}/${otherFile}`)).toBe(404);
  }
});

test('a company cannot read or write the data of another one', async () => {
  const [mine, other] = await Promise.all([createCompany(), createCompany()]);
  const file = async (accountId: string) => ({
    account_id: accountId,
    name: 'Tabela',
    description: 'Preços',
    path: await storeFile(accountId),
  });
  expect((await admin.from('ai_files').insert(await file(other.accountId))).error).toBeNull();

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } }
  );
  expect((await client.auth.signInWithPassword(mine)).error).toBeNull();

  expect((await client.from('ai_files').insert(await file(mine.accountId))).error).toBeNull();
  const { data } = await client.from('ai_files').select('account_id');
  expect(data).toEqual([{ account_id: mine.accountId }]);
  expect((await client.from('ai_files').insert(await file(other.accountId))).error).not.toBeNull();
});
