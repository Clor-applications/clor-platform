import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { PeopleWeb } from '../pages/people';
import { signUpForPeople } from '../pages/signUp';
import { target } from '../scripts/env.mjs';
import { allowNoise, expect, test } from '../support/fixtures';

const code = (i: number) => 'QA-' + String(i).padStart(3, '0');

async function download(page: Page, name: string) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name, exact: true }).click(),
  ]);
  return (await readFile(await file.path(), 'utf8')).replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
}

test('AD1: recover a branch import from the downloaded rows and reconcile both tabs', { tag: '@AD1' }, async ({ guest: page }, info) => {
  test.skip(target !== 'local', 'Creates 97 branches in a fresh disposable local company.');
  test.setTimeout(180_000);
  const id = randomUUID().slice(0, 10);
  const me = await signUpForPeople(page, {
    name: 'Test Owner', company: 'Branch Review ' + id, email: 'branches.' + id + '@e2e.clor.test', password: 'Test!' + randomUUID() + '1',
  });
  const people = new PeopleWeb(page, { name: me.company, orgId: '', branchId: '', code: page.url().split('/o/')[1].split('/')[0] }, info);
  await people.open('Settings');
  await people.main.getByRole('button', { name: /^Access(?:\s|$)/ }).click();
  await people.main.getByRole('button', { name: /^Users & security/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-app', 'admin');
  if (people.isPhone) await page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('navigation', { name: /modules$/ }).getByRole('button', { name: /^Companies/ }).click();
  await page.getByRole('navigation', { name: 'Companies screens' }).getByRole('button', { name: /^Branches/ }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const open = async (lines: string[]) => {
    await button('Import branches').click();
    await page.getByLabel('Choose a CSV or XLSX file').setInputFiles({
      name: 'branches.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\r\n')),
    });
    await button('Review rows').click();
    await expect(page.getByRole('heading', { name: 'Review changes' })).toBeVisible();
  };
  const submitReady = async (amount: number) => {
    const submit = button('Create branches (' + amount + ')');
    await expect(submit).toBeDisabled();
    await page.getByRole('checkbox', { name: /I checked the branches/ }).check();
    await submit.press('Enter');
    await expect(page.getByRole('heading', { name: 'Import results' })).toBeVisible({ timeout: 90_000 });
  };
  const first = Array.from({ length: 97 }, (_, i) =>
    [code(i), 'Practice ' + i, '"12, Main Road"', i < 90 ? 'Karnataka' : ''].join(','));
  const file = ['Branch code,Branch name,Address,State', ...first, ...first.slice(1, 4)];
  await open(file);
  await expect(button('Ready 90')).toBeVisible();
  await expect(button('Needs correction 7')).toBeVisible();
  await expect(button('Skipped 3')).toBeVisible();
  await button('Needs correction 7').press('Enter');
  await expect(button('Correct row 92')).toBeVisible();
  await expect(button('Correct row 98')).toBeVisible();
  await submitReady(90);
  await expect(button('Created 90')).toBeVisible();
  const [header, ...issues] = await download(page, 'Download corrections (7)');
  expect(header).toMatch(/^Original row,Branch code,Branch name,Address,State,/);
  expect(issues.map(line => line.split(',')[0])).toEqual(['92', '93', '94', '95', '96', '97', '98']);
  await button('Done').click();

  const second = await page.context().newPage();
  await second.goto(page.url());
  await expect(second.getByRole('button', { name: 'Import branches' })).toBeVisible();
  await open([header, ...issues.map(line => line.replace('"12, Main Road",,', '"12, Main Road",Karnataka,'))]);
  await expect(page.getByText('Row 92 · Practice 90', { exact: true })).toBeVisible();
  // Lose the reply after the first corrected row reaches the real local service.
  // The next screen must reconcile it before letting the owner try again.
  let lost = false;
  const branches = '**/api/orgs/*/branches';
  allowNoise(info, /^Failed to load resource: net::ERR_CONNECTION_RESET$/);
  await page.route(branches, async route => {
    if (lost || route.request().method() !== 'POST') return route.continue();
    lost = true;
    await route.fetch();
    await route.abort('connectionreset');
  });
  await submitReady(7);
  await page.unroute(branches);
  await expect(page.getByText(/Import stopped at row 92.*branch may already exist/)).toBeVisible();
  await expect(button('Unprocessed 7')).toBeVisible();
  await button('Recheck unfinished rows').press('Enter');
  await expect(button('Skipped 1')).toBeVisible();
  await expect(button('Ready 6')).toBeVisible();
  await expect(page.getByText(/1 skipped.*6 ready/)).toBeVisible();
  await submitReady(6);
  await expect(button('Created 6')).toBeVisible();
  await button('Done').click();
  await open(file);
  await expect(button('Skipped 100')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Create branches/ })).toHaveCount(0);
  await button('Cancel').click();

  const downloads: string[] = [];
  second.on('download', file => downloads.push(file.suggestedFilename()));
  await second.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(second.getByText(/branches changed.*91.*98/i)).toBeVisible();
  expect(downloads).toEqual([]);
  await expect(second.getByRole('button', { name: 'Practice 96', exact: true })).toBeVisible();
  const [columns, ...directory] = await download(second, 'Export');
  expect(downloads).toHaveLength(1);
  expect(columns).toMatch(/^Code,Branch,/);
  expect(directory).toHaveLength(98);
  expect(directory.filter(line => line.startsWith('HO,'))).toHaveLength(1);
  expect(directory.map(row => row.split(',')[0]).filter(key => key.startsWith('QA-')).sort()).toEqual(first.map((_, i) => code(i)));
});
