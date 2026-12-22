import { expect, test } from '@playwright/test';
import { createCompany, login, loginAs } from './helpers';

test('sends a signed-out visitor to the login page', async ({ page }) => {
  await page.goto('/agents');
  await expect(page).toHaveURL(/\/login/);
});

test('signs in with the right password and refuses a wrong one', async ({ page }) => {
  const company = await createCompany();

  await login(page, { ...company, password: 'wrong-password' });
  await expect(page.getByText('Invalid login credentials')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  await loginAs(page, company);
});
