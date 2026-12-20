import { expect, test } from '../support/fixtures';

test('People shows leave tasks even when there are no decisions to make', async ({ asOwner: owner }, testInfo) => {
  await owner.goto('timeWorkspace');
  const tools = owner.main.getByRole('navigation', { name: 'Leave tools' });
  await expect(tools.getByRole('button', { name: 'Leave requests' })).toBeVisible();
  await tools.locator('summary').click();
  for (const name of ['Leave policy', 'Leave year end', 'Holidays', 'Working week', 'Leave block dates', 'Approval rules']) {
    await expect(tools.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await expect(owner.main.getByText('Loading…', { exact: true })).toHaveCount(0);
  expect(await owner.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await testInfo.attach('Leave tools', { body: await owner.page.screenshot(), contentType: 'image/png' });
  await tools.getByRole('button', { name: 'Leave period' }).click();
  await expect(owner.title).toHaveText('Leave period');
  const periods = owner.main.getByRole('list', { name: 'Leave periods' });
  await expect(periods.getByRole('listitem')).toHaveCount(3);
  await testInfo.attach('Leave dates', { body: await owner.page.screenshot(), contentType: 'image/png' });
  await periods.getByRole('button', { name: /^Leave requests,/ }).last().click();
  await expect(owner.title).toHaveText('Leave requests');
  await expect(owner.page).toHaveURL(/year=\d{4}/);
  await owner.main.getByRole('button', { name: 'Enter leave', exact: true }).click();
  await expect(owner.drawerNamed('Enter leave')).toBeVisible();
});

test('A manager can start a personal application directly from the leave overview', async ({ asManager: manager }, testInfo) => {
  await manager.goto('timeWorkspace');
  const tools = manager.main.getByRole('navigation', { name: 'Leave tools' });
  await tools.getByRole('button', { name: 'Apply for leave' }).click();
  await expect(manager.drawerNamed('Ask for leave')).toBeVisible();
  await expect(manager.drawerNamed('Ask for leave').getByRole('button', { name: /send|submit|ask for leave/i }).first()).toBeVisible();
  await testInfo.attach('Apply for leave', { body: await manager.page.screenshot(), contentType: 'image/png' });
});
