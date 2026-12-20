import { expect, test } from '../support/fixtures';

test('A manager can use personal time and preview a colleague without leaving the directory', async ({ asManager: manager }) => {
  await manager.goto('overview');
  const { page, main } = manager;
  const work = main.getByRole('region', { name: 'Your work' });
  await expect(work.getByRole('button', { name: 'Ask for leave' })).toBeEnabled();
  await expect(work.getByRole('button', { name: /^Check (in|out)/i })).toBeEnabled();
  await expect(main.getByText(/View only: your roles let you see Employees/)).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Add employee' })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Employee directory' })).toBeVisible();
  if (manager.isPhone) {
    await main.getByRole('link', { name: 'Employee directory' }).click();
  } else {
    await page.getByRole('navigation', { name: 'People modules' }).getByRole('button', { name: /^Employees/ }).click();
  }
  await expect(manager.title).toHaveText('Employees');
  await expect(main.getByRole('button', { name: 'Add employee' })).toHaveCount(0);
  await expect(main.getByText(/View only: your roles let you see Employees/)).toBeVisible();
  if (manager.isPhone) await main.getByRole('button', { name: /^Actions for / }).first().click();
  await page.getByRole(manager.isPhone ? 'menuitem' : 'button', { name: 'Quick preview' }).first().click();
  const preview = manager.drawerNamed('Employee preview');
  await expect(preview.getByRole('button', { name: 'View profile' })).toBeEnabled();
  await expect(preview.getByText('Joining date')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(manager.title).toHaveText('Employees');
});
