import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const SKETCH = fileURLToPath(new URL('../samples/sketches/login-flow.png', import.meta.url));
const FAKE_LLM = `http://127.0.0.1:${process.env.E2E_LLM_PORT ?? 4011}`;

// The session comes from auth.setup.ts, so these tests do not hit the sign-in rate limit.
async function signIn(page: Page, company: string, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Company').fill(company);
  await page.getByLabel('Username or email').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** Goes to a page from the sidebar on a desktop, or from the menu drawer on a phone. */
async function openFromMenu(page: Page, link: string) {
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name: link, exact: true }).click();
}

test('signs in with an email address as the username', async ({ page, browser, baseURL }) => {
  const email = `pat.${Date.now()}@example.com`;
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Diagrams', level: 1 })).toBeVisible();

  await openFromMenu(page, 'Users');
  await page.getByLabel('Username', { exact: true }).fill(email);
  await page.getByLabel('Display name').fill('Pat Email');
  await page.getByLabel('Temporary password').fill('Temp-Pass-Value-1');
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByText(email)).toBeVisible();

  // The new user signs in from a clean browser, typing the address in capitals.
  const fresh = await browser.newContext({
    baseURL: baseURL ?? '',
    storageState: { cookies: [], origins: [] },
    viewport: page.viewportSize(),
  });
  const other = await fresh.newPage();
  await signIn(other, 'acme', email.toUpperCase(), 'Temp-Pass-Value-1');
  await expect(other).toHaveURL(/change-password/);
  await fresh.close();
});

test('the menu fits the screen and opens on a phone', async ({ page, isMobile }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Diagrams', level: 1 })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  if (isMobile) {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
  } else {
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  }
});

test('no page overflows the screen sideways', async ({ page }) => {
  const routes = [
    ['/', 'Diagrams'],
    ['/sketches', 'Sketches'],
    ['/knowledge', 'Knowledge map'],
    ['/users', 'Users'],
    ['/audit', 'Audit log'],
    ['/settings/ai', 'AI providers'],
    ['/settings/tokens', 'API tokens'],
    ['/settings/integrations', 'Integrations'],
    ['/account', 'My account'],
  ] as const;
  for (const [path, heading] of routes) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} is wider than the screen`).toBeLessThanOrEqual(0);
  }
});

test('requirements, tests and code drafts: code is locked until approval, page fits the screen', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Order fulfilment' }).first().click();
  await page.getByRole('link', { name: 'Requirements, tests & code' }).click();
  await expect(page.getByText('AI-generated draft. A person must review it')).toBeVisible();
  await page.getByLabel('What to generate').selectOption('terraform');
  await expect(page.getByRole('note')).toContainText('approved');
  await expect(page.getByRole('button', { name: /^Generate Terraform/ })).toBeDisabled();
  await page.getByLabel('What to generate').selectOption('requirements');
  await expect(page.getByRole('button', { name: /^Generate Requirements/ })).toBeEnabled();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the editor keeps room for the canvas', async ({ page, isMobile }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Order fulfilment' }).first().click();
  await expect(page.getByRole('toolbar', { name: 'Diagram tools' })).toBeVisible();
  const canvas = await page.getByLabel('Diagram canvas').boundingBox();
  expect(canvas?.width ?? 0).toBeGreaterThan(isMobile ? 300 : 600);
  expect(canvas?.height ?? 0).toBeGreaterThan(isMobile ? 250 : 400);
  if (isMobile) {
    // The inspector, comments and details live in a panel that is opened on demand.
    await expect(page.getByRole('tablist', { name: 'Side panel' })).toBeHidden();
    await page.getByRole('button', { name: 'Panel', exact: true }).click();
    await expect(page.getByRole('tablist', { name: 'Side panel' })).toBeVisible();
  }
});

test('sketch to diagram to export, with models picked from a list', async ({ page }, info) => {
  await page.goto('/');
  await openFromMenu(page, 'AI providers');

  // The model list is fetched from the provider once a key and endpoint are entered.
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'OpenAI (GPT)' }),
  });
  await card.getByLabel('API key').fill('sk-e2e-test-key-123456');
  await card.getByLabel(/Endpoint URL/).fill(FAKE_LLM);
  await card.getByLabel(/Endpoint URL/).blur();
  const model = card.getByRole('combobox');
  await expect(model.locator('option', { hasText: 'gpt-4o-mini' })).toHaveCount(1);
  await model.selectOption('gpt-4o-mini');
  await page.screenshot({ path: info.outputPath('ai-settings.png'), fullPage: true });
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('Saved.')).toBeVisible();
  await card.getByRole('button', { name: 'Test connection' }).click();
  await expect(card.getByText(/Connected/)).toBeVisible();

  await openFromMenu(page, 'Sketches');
  await page.getByLabel('Choose a sketch image').setInputFiles(SKETCH);
  await expect(page.getByRole('region', { name: 'Proposed diagram preview' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('button', { name: 'Create diagram' })).toBeDisabled();

  // Everything the AI was unsure about has to be answered before the diagram is created.
  const confirm = page.getByRole('button', { name: 'Looks right' });
  while ((await confirm.count()) > 0) await confirm.first().click();
  await expect(page.getByText('Nothing left to confirm')).toBeVisible();
  await page.screenshot({ path: info.outputPath('review.png'), fullPage: true });
  await page.getByRole('button', { name: 'Create diagram' }).click();

  await expect(page.getByRole('toolbar', { name: 'Diagram tools' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('editor.png') });
  await page.getByRole('button', { name: /^Export/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Mermaid' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.mmd$/);
});
