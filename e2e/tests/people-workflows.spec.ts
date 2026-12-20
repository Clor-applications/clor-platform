import { expect, test } from '../support/fixtures';
import { choose } from '../support/ui';

test('Find a shift for one person and return to the weekly planner', async ({ asOwner: owner }) => {
  await owner.goto('scheduleCalendar');
  const { main } = owner;
  const day = main.getByRole('button', { name: 'Day list' });
  await expect(day).toHaveAttribute('aria-pressed', String(owner.isPhone));
  await day.click();
  const search = main.getByRole('searchbox', { name: 'Search people by name or code' });
  await expect(main.getByText('Arjun Das', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await search.fill('AT-005');
  await search.press('Enter');
  await expect(main.getByText('Arjun Das', { exact: true })).toHaveCount(0);
  await expect(main.getByText('Imran Khan', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  const roster = owner.page.waitForResponse(r => r.url().includes('/roster?') && r.url().includes('AT-005') && r.ok());
  await main.getByRole('button', { name: 'Next day', exact: true }).click();
  const params = new URL((await roster).url()).searchParams;
  expect(params.get('from')).toBeTruthy();
  expect(params.get('to')).toEqual(params.get('from'));
  await main.getByRole('button', { name: 'Planner', exact: true }).click();
  await main.getByRole('tab', { name: 'Week', exact: true }).click();
  await expect(main.getByRole('button', { name: 'Next week' })).toBeVisible();
});

test('Employees can reach leave and attendance from their requests', async ({ asManager: manager }) => {
  for (const [label, key] of [['My leave', 'myLeave'], ['My attendance', 'myDays']]) {
    await manager.goto('myRequests');
    await manager.main.getByRole('navigation', { name: 'Employee self-service' }).getByRole('button', { name: new RegExp(label) }).click();
    await expect(manager.page).toHaveURL(new RegExp('open=' + key));
    await expect(manager.title).toHaveText(label);
  }
});

test('Filter reports by category and clear an empty search', async ({ asOwner: owner }) => {
  await owner.goto('reportsHome');
  const { main } = owner;
  await expect(main.getByText('Headcount over time')).toBeVisible();
  await choose(main.getByRole('combobox', { name: 'Report category' }), /^Leave\b/);
  await expect(main.getByRole('heading', { name: 'Leave', exact: true })).toBeVisible();
  await expect(main.getByText('Headcount over time')).toHaveCount(0);
  const search = main.getByRole('searchbox', { name: 'Search reports' });
  await search.fill('headcount');
  await search.press('Enter');
  await main.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(main.getByText('Headcount over time')).toBeVisible();
});

test('Employee app selection stays above the first person and can be cleared', async ({ asOwner: owner }) => {
  await owner.goto('selfService');
  const all = owner.main.getByRole('checkbox', { name: 'Pick everyone shown' });
  const first = owner.main.getByRole('checkbox', { name: 'Pick Arjun Das' });
  await expect(first).toBeVisible();
  await all.check();
  await expect(first).toBeChecked();
  await all.uncheck();
  await expect(first).not.toBeChecked();
});
