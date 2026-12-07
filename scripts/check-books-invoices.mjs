import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const booksOrigin = 'https://books.clor.in';
const apiOrigin = 'https://api.clor.in';
const qaEmail = 'clor-qa-viewer@demo.com';
const qaCompany = 'CLOR Live QA Primary';
const timeout = 25_000;

export async function checkBooks(browser, { password, orgId }, { books = booksOrigin, api = apiOrigin } = {}) {
  if (!password || !orgId || !/^[\w-]+$/.test(orgId)) return 'scope';
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 430, height: 932 } });
  const loginUrl = api + '/api/auth/login';
  const invoicePath = '/api/orgs/' + orgId + '/invoices';
  let signedIn = false;
  let wrongScope = false;
  let submitted = false;

  try {
    await context.route('**/*', async (route) => {
      const request = route.request();
      const { origin, pathname } = new URL(request.url());
      const method = request.method();
      if (request.url() === loginUrl && method === 'POST' && submitted && !signedIn) {
        try {
          submitted = false;
          const response = await route.fetch({ maxRedirects: 0, timeout });
          const login = await response.json().catch(() => null);
          if (login?.twoFactorRequired || login?.twoFactorSetupRequired) wrongScope = true;
          if (response.ok() && login?.token) {
            const company = login.companies?.[0];
            if (login.user?.email !== qaEmail || login.activeOrgId !== orgId ||
                login.companies?.length !== 1 || company?.orgId !== orgId ||
                company?.name !== qaCompany || !login.activeBranchId) {
              wrongScope = true;
            }
            if (!wrongScope) {
              const membership = await context.request.get(api + '/api/auth/me', {
                headers: { Authorization: 'Bearer ' + login.token, 'x-org-id': orgId },
                maxRedirects: 0,
                timeout,
              });
              const me = await membership.json().catch(() => null);
              wrongScope = !membership.ok() || me?.activeOrgId !== orgId || me?.isOrgAdmin !== false ||
                me?.accountRole !== 'MEMBER' || me?.orgs?.length !== 1 || !me.allowedBranchIds?.includes(login.activeBranchId);
            }
            if (!wrongScope) {
              const permissions = await context.request.get(api + '/api/orgs/' + orgId + '/permissions/me', {
                headers: {
                  Authorization: 'Bearer ' + login.token, 'x-org-id': orgId, 'x-branch-id': login.activeBranchId,
                },
                maxRedirects: 0,
                timeout,
              });
              const access = await permissions.json().catch(() => null);
              wrongScope = !permissions.ok() || access?.isAdmin !== false || !Array.isArray(access?.permissions) ||
                access.permissions.some((key) => typeof key !== 'string' || !key.endsWith('::VIEW'));
            }
            signedIn = !wrongScope;
          }
          if (signedIn) return route.fulfill({ response });
          return route.fulfill({ status: 401, headers: {
            'access-control-allow-origin': books,
            'access-control-allow-credentials': 'true',
          } });
        } catch {
          return route.abort();
        }
      }
      if (origin === books && ['GET', 'HEAD'].includes(method)) return route.continue();
      if (origin === api && method === 'OPTIONS') return route.continue();
      if (origin === api && signedIn && method === 'GET' && pathname.startsWith('/api/')) {
        const orgHeader = request.headers()['x-org-id'];
        const orgPath = pathname.match(/^\/api\/orgs\/([^/]+)/)?.[1];
        if ((!orgHeader || orgHeader === orgId) && (!orgPath || orgPath === orgId)) return route.continue();
      }
      return route.abort();
    });

    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    await page.goto(books + '/signin', { waitUntil: 'domcontentloaded', timeout });
    await page.getByPlaceholder('you@example.com').fill(qaEmail);
    await page.getByPlaceholder('Enter your password').fill(password);
    const signIn = page.waitForResponse((response) => response.url() === loginUrl && response.request().method() === 'POST')
      .catch(() => null);
    const invoices = page.waitForResponse((response) =>
      response.url() === api + invoicePath && response.request().method() === 'GET' && response.ok(),
    ).catch(() => null);
    submitted = true;
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await signIn;
    if (wrongScope) return 'scope';
    if (!signedIn) return 'signin';
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await page.getByRole('button', { name: 'Sales', exact: true }).click();
    await page.getByRole('button', { name: 'Invoices', exact: true }).click();
    const response = await invoices;
    if (!response || !Array.isArray((await response.json().catch(() => null))?.invoices)) return 'invoices';
    await page.getByRole('heading', { name: 'Sales Invoices', exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Search invoices' }).waitFor();
    await page.getByRole('table').first().waitFor();
    return 'passed';
  } catch {
    return signedIn ? 'invoices' : 'signin';
  } finally {
    await context.close();
  }
}

async function liveBooksIs(revision) {
  if (!/^[a-f0-9]{7,40}$/.test(revision)) return false;
  const response = await fetch(booksOrigin + '/books-version.json', {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return false;
  const { sourceCommit } = await response.json();
  return typeof sourceCommit === 'string' && /^[a-f0-9]{7,40}$/.test(sourceCommit) &&
    (revision.startsWith(sourceCommit) || sourceCommit.startsWith(revision));
}

async function main() {
  const { BOOKS_QA_PASSWORD: password, BOOKS_QA_ORG_ID: orgId, BOOKS_RELEASE_SHA: revision } = process.env;
  if (!password || !orgId) return 'scope';
  if (revision && !await liveBooksIs(revision)) return 'unavailable';
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ timeout });
  try {
    const result = await checkBooks(browser, { password, orgId });
    if (revision && !await liveBooksIs(revision)) return 'unavailable';
    return result;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await main().catch(() => 'unavailable');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'result=' + result + '\n');
  console.log('Books invoice-list check: ' + result);
}
