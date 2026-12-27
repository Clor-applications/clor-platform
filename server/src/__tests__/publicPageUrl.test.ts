import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { publicPageUrl } from '../utils/publicPageUrl.js';

afterEach(() => vi.unstubAllEnvs());

describe('links to the pages People shows without a sign-in', () => {
  it('name the API, not the web app, when the two have their own addresses', () => {
    vi.stubEnv('APP_URL', 'https://app.example.test');
    vi.stubEnv('API_PUBLIC_URL', 'https://api.example.test/');
    expect(publicPageUrl('join/abc')).toBe('https://api.example.test/api/people/join/abc');
  });

  it('use the web address where it passes /api on (a local run)', () => {
    vi.stubEnv('API_PUBLIC_URL', '');
    vi.stubEnv('PUBLIC_API_URL', '');
    vi.stubEnv('APP_URL', 'http://localhost:5173');
    expect(publicPageUrl('offer/abc')).toBe('http://localhost:5173/api/people/offer/abc');
  });

  it('are never built by hand from the web address', () => {
    const dir = join(import.meta.dirname, '../services');
    const byHand = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && /(APP_URL|appUrl)[^\n]*\}\/api\//.test(readFileSync(join(dir, f), 'utf8')));
    expect(byHand).toEqual([]);
  });
});
