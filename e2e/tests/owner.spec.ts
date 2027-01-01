/**
 * Owner / admin scenarios (Suresh): A1, A3, A4, A7.
 * A1 and A7 sign a brand-new person up through the real screens; A3 and A4
 * use the seeded Asha Textiles and Vels Traders.
 */
import { PeopleWeb } from '../pages/people';
import { signUpForPeople } from '../pages/signUp';
import { dmy, shortDate, weekday } from '../support/dates';
import { auditScreen } from '../support/checks';
import { allowNoise, expect, test } from '../support/fixtures';
import { showLeavePeriod } from '../support/leave';
import { choose } from '../support/ui';


const newOwner = (w: { run: string; password: string }, tag: string, retry: number) => ({
  name: 'Lalitha Rao',
  email: `${tag}.${w.run}${retry}@e2e.clor.test`,
  password: w.password,
  company: `${tag === 'solo' ? 'Lalitha Tailoring' : 'Ganga Silks'} ${w.run}${retry}`,
});

test.describe('Suresh owns the account', () => {
  test('A1: first sign-in after sign-up lands in People, ready for the first employee', { tag: ['@A1', '@smoke'] }, async ({ guest: page, w }, testInfo) => {
    const me = await signUpForPeople(page, newOwner(w, 'first', testInfo.retry));
    const people = new PeopleWeb(page, { name: me.company, orgId: '', branchId: '', code: (page.url().match(/\/o\/(\d{10})\//) || [])[1] || '' }, testInfo);
    await expect(page.getByRole('button', { name: /People: switch app/ }), 'lands in People').toBeVisible();

    /* Nothing to configure first: Add employee opens straight away and asks only for the person. */
    await people.open('Employees');
    await people.main.getByRole('button', { name: 'Add employee', exact: true }).click();
    await expect(people.title).toHaveText('Add employee');
    await expect(people.main.getByRole('form', { name: 'Personal' })).toBeVisible();
    await expect(people.main, 'no set-up step stands in the way').not.toContainText(/set up .* first|before you can add|configure/i);
  });

  test('A3: Kavya has HR access and Rahul team-manager access, and each sees exactly that', { tag: ['@A3', '@smoke'] }, async ({ asOwner: suresh, asHR: kavya, asManager: rahul }) => {
    /* Open the access category, then inspect the roles in Members. */
    await suresh.goto();
    await suresh.open('Settings');
    await suresh.main.getByRole('button', { name: /^Access(?:\s|$)/ }).click();
    await suresh.main.getByRole('button', { name: /^Users & security/ }).click();
    /* Workspace opens: in place locally (?app=admin), on staging on the front door's own host (app.), where the address carries no app=. */
    await expect(suresh.page.locator('html')).toHaveAttribute('data-app', 'admin');
    if (suresh.isPhone) await suresh.page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true }).click();
    /* Open Members through the Users module. */
    await suresh.page.getByRole('navigation', { name: /modules$/ }).getByRole('button', { name: /^Users(?: |$)/ }).click();
    await suresh.page.getByRole('navigation', { name: 'Users & access screens' }).getByRole('button', { name: /^Members/ }).click();
    await expect(suresh.page.getByRole('tab', { name: 'Members', exact: true })).toHaveAttribute('aria-selected', 'true');
    await suresh.settle();
    const member = (name: string) => suresh.isPhone
      ? suresh.page.getByRole('list', { name: 'Members of this account' }).getByRole('button', { name: new RegExp(name) })
      : suresh.row(name);
    await expect(member('Kavya Nair')).toContainText('HR Manager');
    await expect(member('Rahul Menon')).toContainText('Team Manager');

    /* Kavya: everyone, and may add people. */
    await kavya.goto();
    await kavya.open('Employees');
    await kavya.main.getByText('Workforce figures', { exact: true }).click();
    await expect(kavya.main.getByRole('button', { name: /working now/i })).toContainText('12');
    await expect(kavya.main.getByRole('button', { name: 'Add employee', exact: true })).toBeVisible();

    /* Rahul: himself and his four, nothing to add, no company settings. */
    await rahul.goto();
    await rahul.open('Employees');
    await rahul.main.getByText('Workforce figures', { exact: true }).click();
    await expect(rahul.main.getByRole('button', { name: /working now/i })).toContainText('5');
    await expect(rahul.main.getByRole('tab', { name: /My team/ })).toContainText('4');
    await expect(rahul.main.getByRole('button', { name: 'Add employee', exact: true })).toHaveCount(0);
    for (const name of ['Arjun Das', 'Meena Iyer', 'Kavya Nair', 'Farah Reddy']) await expect(rahul.main).not.toContainText(name);
  });

  test('A4: switch to Vels Traders: only Vels’s people, nothing of Asha’s', { tag: ['@A4', '@smoke'] }, async ({ asOwner: suresh, w }, testInfo) => {
    allowNoise(testInfo, /404|Not Found/);
    await suresh.goto();
    await suresh.open('Employees');
    await expect(suresh.main).toContainText('Priya Sharma');

    await suresh.switchCompany(w.vels.name);
    await expect(suresh.page).toHaveURL(new RegExp(`/o/${w.vels.code}/`));
    const vels = new PeopleWeb(suresh.page, w.vels, testInfo);
    await vels.open('Employees');
    await expect(vels.main).toContainText('Velmurugan Sekar');
    await expect(vels.main).toContainText('Selvi Raman');
    for (const p of Object.values(w.people)) await expect(vels.main).not.toContainText(p.name);

    /* Search, the address, and Back: still nothing of Asha's. */
    await vels.main.getByRole('searchbox', { name: 'Search employees' }).fill('Priya');
    await expect(vels.employeeLink('Priya Sharma')).toHaveCount(0);
    await suresh.page.goto(`/o/${w.vels.code}/?app=people&open=employee&s.id=${w.people.priya.id}`);
    await expect(vels.main).toContainText(/not available|not found/i);
    await expect(vels.main).not.toContainText('Priya Sharma');
    await suresh.page.goBack();
    expect((await suresh.companyInUse())?.trim()).toBe(w.vels.name);
    await expect(vels.main).not.toContainText('Priya Sharma');
  });

  test('Text size in the profile menu supports keyboard selection without closing the menu', async ({ asOwner: owner }, testInfo) => {
    await owner.goto();
    await owner.open('Employees');
    const menu = await owner.openYourMenu();
    const sizes = menu.getByRole('group', { name: 'Text size' });
    await expect(sizes).toBeVisible();
    await auditScreen(owner.page, testInfo, { title: false });
    const medium = sizes.getByRole('menuitemradio', { name: 'Medium' });
    const large = sizes.getByRole('menuitemradio', { name: 'Large' });
    await expect(medium).toBeChecked();
    await medium.press('ArrowDown');
    await expect(large).toBeFocused();
    await owner.page.keyboard.press('Enter');
    await expect(large).toBeChecked();
    await expect(medium).not.toBeChecked();
    await expect(owner.page.locator('html')).toHaveAttribute('data-text-size', 'large');
    await medium.click();
    await expect(medium).toBeChecked();
    await owner.page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('A4b: on a phone the bar fits with two companies; the company is chosen in the app menu', { tag: ['@A4b'] }, async ({ asOwner: suresh, w }) => {
    /* #80 QA: at 390px the Company picker ran under the bell and the profile button. */
    await suresh.page.setViewportSize({ width: 390, height: 844 });
    await suresh.goto();
    const right = await suresh.page.getByRole('banner').evaluate((bar) => Math.max(...Array.from(bar.querySelectorAll('button, select, label')).map((e) => e.getBoundingClientRect().right)));
    expect(right, 'nothing in the bar past the screen').toBeLessThanOrEqual(390);
    expect((await suresh.companyInUse())?.trim()).toBe(w.asha.name);
  });

  test('A4c: on a phone the Workspace bar fits and still switches company', { tag: ['@A4c'] }, async ({ asOwner: suresh, w }, testInfo) => {
    /* Workspace exposes the active company and company switcher in the profile menu on phones. */
    allowNoise(testInfo, /404|Not Found/);
    await suresh.page.setViewportSize({ width: 390, height: 844 });
    await suresh.page.goto(`/o/${w.asha.code}/?app=admin`);
    const bar = suresh.page.getByRole('banner');
    const profile = bar.getByRole('button', { name: /^Your menu: / });
    await expect(profile).toHaveAccessibleName(new RegExp(w.asha.name, 'i'));
    const right = await bar.evaluate((b) => Math.max(...Array.from(b.querySelectorAll('button, select, label')).map((e) => e.getBoundingClientRect().right)));
    expect(right, 'nothing in the bar past the screen').toBeLessThanOrEqual(390);
    /* DESIGN.md's touch size: the bar's buttons and the menu's companies at least 44px. */
    const small = await bar.evaluate((b) => Array.from(b.querySelectorAll('.ui-icon-btn')).map((e) => e.getBoundingClientRect()).filter((r) => r.width && (r.width < 44 || r.height < 44)).length);
    expect(small, 'bar buttons under 44px').toBe(0);
    const menu = await suresh.openYourMenu();
    const box = await menu.boundingBox();
    expect(box!.x, 'menu inside the 16px gutter').toBeGreaterThanOrEqual(16);
    expect(box!.x + box!.width, 'menu inside the 16px gutter').toBeLessThanOrEqual(374);
    const companies = menu.getByRole('group', { name: 'Company', exact: true });
    await expect(companies.getByRole('menuitemradio', { name: w.asha.name, checked: true })).toBeVisible();
    const rows = await companies.getByRole('menuitemradio').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(Math.min(...rows), 'company rows under 44px').toBeGreaterThanOrEqual(44);
    await companies.getByRole('menuitemradio', { name: w.vels.name, exact: true }).click();
    await expect(suresh.page).toHaveURL(new RegExp(`/o/${w.vels.code}/`));
    expect((await suresh.companyInUse())?.trim()).toBe(w.vels.name);
    /* Ends back in People: the Workspace home's own off pills fail axe contrast (admin app, reported apart). */
    await new PeopleWeb(suresh.page, w.vels, testInfo).goto();
  });

  test('A7: a one-person business does everything alone', { tag: ['@A7'] }, async ({ guest: page, w }, testInfo) => {
    const me = await signUpForPeople(page, newOwner(w, 'solo', testInfo.retry));
    const code = (page.url().match(/\/o\/(\d{10})\//) || [])[1] || '';
    const people = new PeopleWeb(page, { name: me.company, orgId: '', branchId: '', code }, testInfo);

    /* She puts herself on the employee list. */
    await people.open('Employees');
    await people.main.getByRole('button', { name: 'Add employee', exact: true }).click();
    await people.main.getByLabel('First name').fill('Lalitha');
    await people.main.getByLabel('Last name').fill('Rao');
    await people.main.getByLabel('Work email').fill(me.email);
    await people.main.getByLabel('Work email').press('Tab');
    await people.main.getByRole('form', { name: 'Personal', exact: true }).getByRole('button', { name: 'Continue' }).click();
    await people.main.getByLabel('Joining date').fill('01/04/2024');
    await people.main.getByRole('form', { name: 'Employment', exact: true }).getByRole('button', { name: 'Continue' }).click();
    await people.main.getByRole('form', { name: 'Organisation', exact: true }).getByRole('button', { name: 'Continue' }).click();
    await expect(people.main.getByRole('form', { name: 'Review' })).toContainText(me.email);
    await people.main.getByRole('button', { name: 'Create employee' }).click();
    await expect(people.title).toContainText('Lalitha Rao');

    /* A leave type of her own, from the usual ones. */
    await people.openSetting('Leave policy');
    await expect(people.title).toHaveText('Leave policy');
    await people.main.getByRole('button', { name: 'Casual Leave', exact: true }).click();
    const typeForm = people.page.getByRole('dialog').last();
    await typeForm.getByRole('button', { name: /^(Save|Add|Create)/ }).last().click();
    await expect(people.row('Casual Leave')).toBeVisible();

    /* Her own leave: asked, and decided, with nobody else in the company. */
    const from = weekday(2 + testInfo.retry, 1);
    await people.openMine('My leave');
    /* Her file links on this first visit: My leave shows her leave at once, never "no employee file" until a reload. */
    await expect(people.main.getByRole('button', { name: 'Ask for leave' })).toBeVisible();
    await expect(people.main.getByText('No employee file is linked to your sign-in')).toHaveCount(0);
    await people.main.getByRole('button', { name: 'Ask for leave' }).click();
    const ask = people.drawerNamed('Ask for leave');
    await choose(ask.getByLabel('Leave type'), 'Casual Leave');
    await ask.getByLabel('First day').fill(dmy(from));
    await ask.getByLabel('Reason').fill('Supplier visit in Surat');
    await ask.getByRole('button', { name: 'Send' }).click();
    await expect(ask).toBeHidden();

    await showLeavePeriod(people.main, from);
    /* (A phone's list shows the date, not the reason.) */
    const mine = people.row(people.isPhone ? shortDate(from) : 'Supplier visit in Surat');
    await expect(mine).toContainText('Waiting');

    /* Nobody above her and nobody else to approve: it waits in her own Approvals, saying why she may decide it. */
    await people.open('Inbox');
    const own = people.row('Lalitha Rao', /Casual Leave/);
    await expect(own).toContainText(/only approver/i);
    await expect(own).toContainText(/logged/i);
    await (await people.approve('Lalitha Rao', /Casual Leave/)).click();
    await expect(people.row('Lalitha Rao', /Casual Leave/)).toHaveCount(0);
    /* With nothing left to approve, the inbox opens on her own joining tasks; To approve is empty. */
    await people.main.getByRole('tab', { name: /^To approve/ }).click();
    await expect(people.main.getByRole('tab', { name: /^To approve/ })).toHaveAttribute('aria-selected', 'true');
    await expect(people.main).toContainText('Nothing waiting for you');
    await people.openMine('My leave');
    await showLeavePeriod(people.main, from);
    await expect(mine).toContainText('Approved');
  });
});
