// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { listVoucherFormats, saveVoucherFormat } from './masters';

afterEach(() => vi.unstubAllGlobals());

it('loads and saves company voucher formats with the current branch, independent of warehouse', async () => {
  const values = { activeOrgId: 'qa-org', activeBranchId: 'north', activeWarehouseId: 'stock' };
  vi.stubGlobal('localStorage', { getItem: (key) => values[key] ?? null });
  const request = vi.fn(async () => Response.json({ formats: [] }));
  vi.stubGlobal('fetch', request);

  await listVoucherFormats('qa-org');
  values.activeBranchId = 'south';
  await saveVoucherFormat('qa-org', 'invoice', { prefix: 'INV-' });

  expect(request.mock.calls).toHaveLength(2);
  for (const [index, branch] of ['north', 'south'].entries()) {
    const [url, options] = request.mock.calls[index];
    expect(url).toMatch(index ? /\/orgs\/qa-org\/voucher-formats\/invoice$/ : /\/orgs\/qa-org\/voucher-formats$/);
    expect(options.method).toBe(index ? 'PUT' : 'GET');
    expect(options.headers).toMatchObject({ 'x-org-id': 'qa-org', 'x-branch-id': branch });
    expect(options.headers).not.toHaveProperty('x-warehouse-id');
  }
});
