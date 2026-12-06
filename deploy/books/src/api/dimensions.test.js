import { afterEach, expect, it, vi } from 'vitest';
import { createCentreGroup, getDimensionReport, listDimensionOptions, selectedDimensionOrg } from './dimensions';

const apiFetch = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('./http', () => ({ apiFetch }));

afterEach(() => {
  localStorage.clear();
  apiFetch.mockClear();
});

it('uses the displayed Books company for options, group saves and reports', async () => {
  localStorage.setItem('activeOrgId', 'stale-company');
  const org = selectedDimensionOrg({ profile: { backendCompanyId: 'selected-company' } });
  await listDimensionOptions('COST_CENTRE', org);
  await createCentreGroup('COST_CENTRE', { name: 'Operations' }, org);
  await getDimensionReport('PROFIT_CENTRE', { from: '2026-12-01' }, org);

  const headers = { 'x-org-id': 'selected-company' };
  expect(apiFetch).toHaveBeenNthCalledWith(1, '/orgs/selected-company/dimensions/COST_CENTRE/options', expect.objectContaining({
    headers, skipBranchHeader: true,
  }));
  expect(apiFetch).toHaveBeenNthCalledWith(2, '/orgs/selected-company/dimensions/COST_CENTRE/groups', expect.objectContaining({
    headers, method: 'POST', body: { name: 'Operations' },
  }));
  expect(apiFetch).toHaveBeenNthCalledWith(3, '/orgs/selected-company/dimensions/PROFIT_CENTRE/report?from=2026-12-01', expect.objectContaining({ headers }));
});
