import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import { chromium } from 'playwright';
import { checkBooks } from './check-books-invoices.mjs';

const credentials = { password: 'fixture-password', orgId: 'test-org' };

async function serve(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

async function withBooks(t, { loginOrg = 'test-org', admin = false, writePermission = false, secondFactor = false, validInvoices = true }, run) {
  const requests = [];
  let books;
  const api = await serve(t, (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', books);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-org-id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PATCH');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') return res.end();
    requests.push(req.method + ' ' + req.url);
    if (req.url === '/api/auth/login') return res.end(JSON.stringify(secondFactor ? { twoFactorRequired: true } : {
      token: 'fixture-token',
      user: { email: 'clor-qa-viewer@demo.com' },
      activeOrgId: loginOrg,
      activeBranchId: 'test-branch',
      companies: [{ orgId: loginOrg, name: 'CLOR Live QA Primary' }],
    }));
    if (req.url === '/api/auth/me') return res.end(JSON.stringify({
      activeOrgId: 'test-org', accountRole: 'MEMBER', isOrgAdmin: admin, orgs: [{ orgId: 'test-org' }], allowedBranchIds: ['test-branch'],
    }));
    if (req.url === '/api/orgs/test-org/permissions/me') return res.end(JSON.stringify({
      isAdmin: false, permissions: [writePermission ? 'SALES::Invoices::EDIT' : 'SALES::Invoices::VIEW'],
    }));
    return res.end(JSON.stringify(validInvoices ? { invoices: [] } : {}));
  });
  books = await serve(t, (_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`
      <form><input placeholder="you@example.com"><input type="password" placeholder="Enter your password"><button>Sign In</button></form>
      <script>
        const api = ${JSON.stringify(api)};
        document.querySelector('form').onsubmit = async (event) => {
          event.preventDefault();
          const session = await fetch(api + '/api/auth/login', {
            method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}',
          });
          if (!session.ok) return;
          const { activeOrgId } = await session.json();
          const invoices = api + '/api/orgs/' + activeOrgId + '/invoices';
          await fetch(invoices, { method: 'PATCH' }).catch(() => {});
          await fetch(api + '/api/orgs/someone-else/invoices').catch(() => {});
          document.body.innerHTML = '<h1>Home</h1><button>Open navigation</button><nav></nav>';
          const nav = document.querySelector('nav');
          document.querySelector('button').onclick = () => {
            nav.innerHTML = '<button>Sales</button>';
            nav.querySelector('button').onclick = () => {
              nav.innerHTML = '<button>Invoices</button>';
              nav.querySelector('button').onclick = async () => {
                await fetch(invoices);
                document.body.innerHTML = '<h1>Sales Invoices</h1><input aria-label="Search invoices"><table><tbody><tr><td>Invoices</td></tr></tbody></table>';
              };
            };
          };
        };
      </script>`);
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const result = await checkBooks(browser, credentials, { books, api });
  run(result, requests);
}

describe('Books release browser check', () => {
  it('passes an empty, readable list and blocks writes and other companies before they reach the API', (t) =>
    withBooks(t, {}, (result, requests) => {
      assert.equal(result, 'passed');
      assert.deepEqual(requests, ['POST /api/auth/login', 'GET /api/auth/me', 'GET /api/orgs/test-org/permissions/me', 'GET /api/orgs/test-org/invoices']);
    }));

  it('never opens invoices under the wrong company', (t) =>
    withBooks(t, { loginOrg: 'different-org' }, (result, requests) => {
      assert.equal(result, 'scope');
      assert.deepEqual(requests, ['POST /api/auth/login']);
    }));

  it('never opens invoices with an administrator session', (t) =>
    withBooks(t, { admin: true }, (result, requests) => {
      assert.equal(result, 'scope');
      assert.deepEqual(requests, ['POST /api/auth/login', 'GET /api/auth/me']);
    }));

  it('rejects a QA account that can edit invoices', (t) =>
    withBooks(t, { writePermission: true }, (result, requests) => {
      assert.equal(result, 'scope');
      assert.deepEqual(requests, ['POST /api/auth/login', 'GET /api/auth/me', 'GET /api/orgs/test-org/permissions/me']);
    }));

  it('stops at the two-factor challenge', (t) =>
    withBooks(t, { secondFactor: true }, (result, requests) => {
      assert.equal(result, 'scope');
      assert.deepEqual(requests, ['POST /api/auth/login']);
    }));

  it('fails when the invoice response has no list', (t) =>
    withBooks(t, { validInvoices: false }, (result, requests) => {
      assert.equal(result, 'invoices');
      assert.equal(requests.at(-1), 'GET /api/orgs/test-org/invoices');
    }));
});
