/**
 * The joining form an employer sends a new person, opened with no sign-in from
 * the exact address in the message. The web app and the API have addresses of
 * their own here, as on live, so a link that names the web app fails this.
 */
import { expect, test } from '@playwright/test';

import { apiPort, target } from '../scripts/env.mjs';
import { as, auth } from '../support/api';

test('W3: a new joiner opens the link they were sent and sends their details', { tag: ['@W3'] }, async ({ page }, testInfo) => {
  const run = `${Date.now().toString(36)}${testInfo.retry}`;
  const { token } = await auth.signup(`joins.${run}.${testInfo.project.name}@e2e.clor.test`, `Join-${run}-link-9`, 'Lalitha Rao');
  const { company, branch } = await auth.setupCompany(token, `Rao Textiles ${run}`, 'Karnataka');
  const hr = as({ token, orgId: company.orgId, branchId: branch.id });
  const { employee } = await hr.post(`/orgs/${company.orgId}/people/employees`, { name: 'Pooja Kumar', code: 'IN-1', dateOfJoining: '2027-01-11', designation: 'Designer' });
  const { link } = await hr.post(`/orgs/${company.orgId}/people/employees/${employee.id}/invites`, { channel: 'SMS', sentTo: '9876543210' });
  if (target === 'local') expect(new URL(link).port, 'the link names the API, not the web app').toBe(String(apiPort));

  await page.goto(link);
  await expect(page.getByRole('heading', { name: `Welcome to Rao Textiles ${run}` })).toBeVisible();
  await page.locator('[name="city"]').fill('Mysuru');
  await page.getByLabel('The details above are true and complete.').check();
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url() === link);
  await page.getByRole('button', { name: 'Send to HR' }).click();
  expect((await sent).status()).toBe(200);
});
