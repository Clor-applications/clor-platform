import { describe, expect, it, vi } from 'vitest';
import worker from '../deploy/cloudflare/frontend-preview.mjs';
import html from '../index.html?raw';

const assetResponse = () => new Response(html, { headers: { 'content-type': 'text/html' } });

class TestRewriter {
  handlers = [];

  on(selector, handler) {
    this.handlers.push([selector, handler]);
    return this;
  }

  async transform(response) {
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
    for (const [selector, handler] of this.handlers) {
      for (const node of parsed.querySelectorAll(selector)) {
        handler.element({
          setAttribute: (name, value) => node.setAttribute(name, value),
          setInnerContent: (value) => { node.textContent = value; },
        });
      }
    }
    return new Response(parsed.documentElement.outerHTML, { headers: response.headers });
  }
}

describe('CLOR Pages previews', () => {
  it.each([
    ['https://people.clor.in/o/1234567890/?private=staff', 'People', 'https://people.clor.in/', 'og-people'],
    ['https://attendance.clor.in/', 'Attendance', 'https://attendance.clor.in/', 'og-attendance'],
    ['https://payroll.clor.in/', 'Payroll', 'https://payroll.clor.in/', 'og-payroll'],
    ['https://app.clor.in/ops', 'Ops', 'https://app.clor.in/ops', 'og'],
  ])('serves safe public metadata for %s', async (source, app, canonical, image) => {
    vi.stubGlobal('HTMLRewriter', TestRewriter);
    try {
      const response = await worker.fetch(new Request(source), { ASSETS: { fetch: assetResponse } });
      const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      expect(parsed.title).toBe('CLOR ' + app);
      expect(parsed.querySelector('meta[property="og:url"]').content).toBe(canonical);
      expect(parsed.querySelector('meta[property="og:image"]').content).toBe('https://clor.in/brand/' + image + '.png');
      expect(parsed.querySelector('meta[name="twitter:title"]').content).toBe('CLOR ' + app);
      expect(parsed.querySelectorAll('meta[property="og:title"]')).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('passes binary assets and the default Admin Centre page through untouched', async () => {
    const request = new Request('https://people.clor.in/assets/app.js');
    const expected = new Response('console.log("asset");', { headers: { 'content-type': 'application/javascript' } });
    const fetch = vi.fn().mockResolvedValue(expected);
    await expect(worker.fetch(request, { ASSETS: { fetch } })).resolves.toBe(expected);
    expect(fetch).toHaveBeenCalledWith(request);

    const response = await worker.fetch(new Request('https://app.clor.in/'), { ASSETS: { fetch: assetResponse } });
    expect(await response.text()).toBe(html);
  });
});
