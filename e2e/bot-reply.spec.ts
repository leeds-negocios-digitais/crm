import { expect, test } from '@playwright/test';
import { admin, connectBot, createCompany, customerSays, loginAs, sentTo, storeFile } from './helpers';

const phone = () => `5551${String(Date.now()).slice(-9)}`;

test('answers a customer with text and the registered file, and shows it in the inbox', async ({
  page,
  request,
}) => {
  const company = await createCompany();
  const phoneNumberId = await connectBot(company);
  const { error } = await admin.from('ai_files').insert({
    account_id: company.accountId,
    name: 'Portfólio de serviços',
    description: 'Enviar quando perguntarem o que fazemos.',
    path: await storeFile(company.accountId),
  });
  expect(error).toBeNull();

  const from = phone();
  const response = await customerSays(request, { phoneNumberId, from, text: 'O que vocês fazem?' });
  expect(response.status()).toBe(200);

  await expect.poll(() => sentTo(from).map((m) => m.type), { timeout: 15_000 }).toEqual(['text', 'document']);
  const [text, document] = sentTo(from);
  expect(text.text?.body).toBe('Fazemos corrimão e escada em inox.');
  // Meta downloads the file from this link, without a session.
  expect((await request.get(document.document!.link)).status()).toBe(200);

  await loginAs(page, company);
  await page.goto('/inbox');
  await page.getByText('Cliente E2E').first().click();
  await expect(page.getByText('O que vocês fazem?').first()).toBeVisible();
  await expect(page.getByText('Fazemos corrimão e escada em inox.').first()).toBeVisible();
  await expect(page.getByText('Portfólio de serviços').first()).toBeVisible();
});

test('ignores a webhook that Meta did not sign', async ({ request }) => {
  const from = phone();
  const response = await customerSays(request, {
    phoneNumberId: '1',
    from,
    text: 'oi',
    secret: 'not-the-secret',
  });
  expect(response.status()).toBe(401);
  expect(sentTo(from)).toEqual([]);
});
