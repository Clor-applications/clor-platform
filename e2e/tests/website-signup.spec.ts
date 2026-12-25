/**
 * From clor.in into the product: the website's "Sign up" and "Request a demo"
 * doors, opened with the same addresses the site links to (website/src/site.js,
 * signUpFor and demoFor). Uses new accounts only, so it needs no seeded world.
 */
import { expect, test } from '@playwright/test';

import { apiURL } from '../scripts/env.mjs';
import { choose } from '../support/ui';

const run = Date.now().toString(36);
const password = `Start-${run}-trial-9`;

/* The site's slug, the name on the page, and the app the new owner should land in. */
const DOORS = [
  { slug: 'people', name: 'People', app: 'people' },
  { slug: 'attendance', name: 'Attendance', app: 'attendance' },
  { slug: 'payroll', name: 'Payroll', app: 'payroll' },
  { slug: 'books', name: 'Books', app: 'accounting' },
];

for (const door of DOORS) {
  test(`W1: signing up for ${door.name} from clor.in opens ${door.name}`, { tag: ['@W1'] }, async ({ page }, testInfo) => {
    const email = `${door.slug}.${run}.${testInfo.project.name}${testInfo.retry}@e2e.clor.test`;
    await page.goto(`/start?app=${door.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: `Sign up for ${door.name}` })).toBeVisible();
    await expect(page.getByText(/30 days free/)).toBeVisible();
    await page.getByLabel('Work email').fill(email);
    const started = page.waitForResponse((r) => /\/public\/signup\/start$/.test(new URL(r.url()).pathname));
    await page.getByRole('button', { name: 'Send me the link' }).click();
    const { devStartToken } = (await (await started).json()) as { devStartToken?: string };
    expect(devStartToken, 'the API returns the email link token outside production').toBeTruthy();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

    /* The link in the email. */
    await page.goto(`/start?t=${devStartToken}`);
    await expect(page.getByRole('heading', { name: 'Set up your company' })).toBeVisible();
    await page.getByLabel('Your name').fill('Lalitha Rao');
    await page.getByLabel('Company name').fill(`${door.name} Traders ${run}`);
    await page.getByLabel('Choose a password').fill(password);
    if (door.slug === 'books') await choose(page.getByLabel('State of your head office'), 'Karnataka');
    await expect(page.getByRole('checkbox', { name: door.name, exact: true })).toBeChecked();
    await page.getByRole('button', { name: /^Open/ }).click();

    await expect(page).toHaveURL(/\/o\/\d{10}\//, { timeout: 60_000 });
    await expect(page.locator('html')).toHaveAttribute('data-app', door.app);

    /* The same account in Admin center shows the trial the website promised. */
    const code = page.url().match(/\/o\/(\d{10})\//)![1];
    await page.goto(`/o/${code}/?app=admin`);
    await expect(page.locator('html')).toHaveAttribute('data-app', 'admin');
    await expect(page.getByRole('main')).toContainText(/trial/i);
  });
}

test('W2: a demo request from clor.in opens the sample company, read-only', { tag: ['@W2'] }, async ({ page, request }, testInfo) => {
  const sent = await request.post(`${apiURL}/public/demo-requests`, {
    data: { name: 'Lalitha Rao', company: `Rao Textiles ${run}`, email: `demo.${run}.${testInfo.project.name}${testInfo.retry}@e2e.clor.test`, apps: ['people'] },
  });
  expect(sent.status()).toBe(201);
  const { explore } = (await sent.json()) as { explore: { url: string } | null };
  expect(explore?.url, 'the answer carries the sample company link').toBeTruthy();
  const link = new URL(explore!.url);
  await page.goto(link.pathname + link.search);
  await expect(page.locator('html')).toHaveAttribute('data-app', 'people', { timeout: 60_000 });
  await expect(page.getByRole('link', { name: 'Start your own company' })).toBeVisible();

  /* "Start your own company" leaves the sample and opens sign-up. */
  await page.getByRole('link', { name: 'Start your own company' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Create your account|Sign up/ })).toBeVisible();
});
