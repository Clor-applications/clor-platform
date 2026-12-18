import { afterEach, expect, it, vi } from 'vitest';
import { setPlatformContext } from '@platform/context';
import { createCentreGroup, listDimensionOptions } from './dimensions';

const apiFetch = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@platform/http', () => ({ apiFetch }));

afterEach(() => {
  setPlatformContext({ orgId: '' });
  localStorage.clear();
  apiFetch.mockClear();
});

it('uses the selected shell company for options and group saves', async () => {
  localStorage.setItem('activeOrgId', 'stale-company');
  setPlatformContext({ orgId: 'selected-company' });
  await listDimensionOptions('COST_CENTRE');
  await createCentreGroup('COST_CENTRE', { name: 'Operations' });

  expect(apiFetch).toHaveBeenNthCalledWith(1, '/orgs/selected-company/dimensions/COST_CENTRE/options', expect.any(Object));
  expect(apiFetch).toHaveBeenNthCalledWith(2, '/orgs/selected-company/dimensions/COST_CENTRE/groups', expect.objectContaining({
    method: 'POST', body: { name: 'Operations' },
  }));
});
