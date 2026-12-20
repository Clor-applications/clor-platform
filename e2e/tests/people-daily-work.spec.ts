import { expect, test } from '../support/fixtures';

test('HR can return to an earlier onboarding step without losing the name', async ({ asHR: hr }) => {
  await hr.goto('employeeNew');
  const first = hr.main.getByLabel('First name');
  await first.fill('Anika');
  await hr.main.getByRole('button', { name: 'Continue' }).click();
  await expect(hr.main.getByRole('form', { name: 'Employment' })).toBeVisible();
  await hr.main.getByRole('button', { name: 'Return to Personal' }).click();
  await expect(first).toHaveValue('Anika');
  await expect(hr.main.getByRole('button', { name: 'Return to Review' })).toHaveCount(0);
});

test('An owner can find onboarding by task and open a joining plan', async ({ asOwner: owner }) => {
  const { main } = owner;
  await owner.goto('settings');
  const quick = main.getByRole('navigation', { name: 'Common settings' });
  await expect(quick.getByRole('button', { name: 'Leave policy' })).toBeVisible();
  const input = main.getByRole('searchbox', { name: 'Search all settings' });
  await input.fill('onboarding');
  await input.press('Enter');
  await expect(quick).toBeHidden();
  await main.getByRole('button', { name: 'Joining & leaving steps' }).click();
  await expect(owner.title).toHaveText('Joining & leaving steps');
  await owner.goto('joiners&s.view=joined');
  const name = main.getByText('Kavya Nair', { exact: true }).filter({ visible: true }).first();
  await expect(name).toBeVisible();
  if (owner.isPhone) {
    const card = main.locator('.people-joining-card').filter({ hasText: 'Kavya Nair' });
    await expect(card.getByText('Next step', { exact: true })).toBeVisible();
    expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await name.click();
  await expect(owner.drawerNamed('Kavya Nair')).toBeVisible();
});

test('Removing a correction filter keeps the other filter and opens the request form', async ({ asOwner: owner }) => {
  await owner.goto('attendanceRequests&s.kind=WFH&s.month=2026-12');
  const filters = owner.main.getByRole('group', { name: 'Active correction filters' });
  await filters.getByRole('button', { name: 'Remove Work from home' }).click();
  await expect(owner.page).not.toHaveURL(/s\.kind=/);
  await expect(owner.page).toHaveURL(/s\.month=2026-12/);
  await filters.getByRole('button', { name: /^Remove / }).click();
  await expect(filters).toBeHidden();
  await owner.main.getByRole('button', { name: 'Enter request' }).click();
  await expect(owner.drawerNamed('Enter request')).toBeVisible();
});
