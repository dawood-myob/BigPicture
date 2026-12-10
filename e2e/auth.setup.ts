import { fileURLToPath } from 'node:url';
import { expect, test as setup } from '@playwright/test';

const ADMIN_STATE = fileURLToPath(new URL('./.auth/acme-admin.json', import.meta.url));

// Signs in once and saves the session, so the tests stay under the sign-in rate limit.
setup('sign in as the demo company admin', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Company').fill('acme');
  await page.getByLabel('Username or email').fill('acme-admin');
  await page.getByLabel('Password', { exact: true }).fill('Demo-Pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Diagrams', level: 1 })).toBeVisible();
  await page.context().storageState({ path: ADMIN_STATE });
});
