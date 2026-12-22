import { expect, test } from '@playwright/test';
import { createCompany, loginAs } from './helpers';

test('registers a file for the bot and removes it', async ({ page }) => {
  await loginAs(page, await createCompany());
  await page.goto('/agents');
  await page.getByRole('tab', { name: 'Configuração' }).click();

  await page.getByRole('button', { name: 'Adicionar arquivo' }).click();
  await page.locator('#ai-file').setInputFiles({
    name: 'portfolio.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 e2e'),
  });
  await page.locator('#ai-file-name').fill('Portfólio de serviços');
  await page.locator('#ai-file-description').fill('Enviar quando perguntarem o que fazemos.');
  await page.locator('#ai-file-description').press('Enter');

  const row = page.getByRole('listitem').filter({ hasText: 'Portfólio de serviços' });
  await expect(row).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Configuração' }).click();
  await expect(row).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await row.getByRole('button').click();
  await expect(row).toHaveCount(0);
});
