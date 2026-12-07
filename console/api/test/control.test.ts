import { describe, expect, it, vi } from 'vitest';

import { readReadiness } from '../src/platformStatus.js';
import { world } from './helpers.js';

describe('platform control', () => {
  it('reports front-door failures and database readiness without changing anything', async () => {
    const probe = vi.fn<typeof fetch>(async (url) => {
      if (url === 'https://books.clor.in/') return new Response(null, { status: 503 });
      if (url === 'https://ops.clor.in/') throw new Error('unreachable');
      return new Response(null, { status: 200 });
    });
    const w = await world({ publicFetch: probe });
    const { agent } = await w.as('VIEWER');

    const result = await agent.get('/api/control').expect(200);
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.body.api).toMatchObject({ healthy: true, status: 200 });
    expect(result.body.databases).toEqual(expect.arrayContaining([
      { id: 'accounting', name: 'Books', healthy: true },
      { id: 'people', name: 'People and Attendance', healthy: true },
    ]));
    expect(result.body.surfaces).toHaveLength(8);
    expect(result.body.surfaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'books', status: 503 }),
      expect.objectContaining({ id: 'ops', status: null }),
      expect.objectContaining({ id: 'people', status: 200 }),
    ]));
    expect(probe).toHaveBeenCalledWith('https://books.clor.in/', expect.objectContaining({ method: 'HEAD', redirect: 'manual' }));
    expect(w.github.calls).toEqual([]);
  });

  it('reports failed checks from a degraded API and ignores undocumented results', async () => {
    const response = new Response(JSON.stringify({ checks: { people: false, accounting: true, payroll: 'unknown', internal: true } }), { status: 503 });
    expect(await readReadiness(response)).toEqual({ status: 503, ok: false, checks: { people: false, accounting: true } });
  });
});
