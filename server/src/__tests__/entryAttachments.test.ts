import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise<void>(resolve => app.close(() => resolve())));

async function company() {
  const signup = await request(app).post('/api/auth/signup').send({
    email: 'files.' + crypto.randomUUID() + '@example.com', password: 'Passw0rd!23', name: 'Test owner',
  }).expect(200);
  const auth = { Authorization: 'Bearer ' + signup.body.token };
  const setup = await request(app).post('/api/auth/setup-company').set(auth)
    .send({ companyName: 'Documents ' + crypto.randomUUID(), state: 'Karnataka' }).expect(200);
  const orgId = setup.body.company.orgId, branchId = setup.body.branch.id;
  const headers = { ...auth, 'x-org-id': orgId, 'x-branch-id': branchId };
  const base = '/api/orgs/' + orgId;
  return {
    branchId,
    post: (path: string, body: object) => request(app).post(base + path).set(headers).send(body),
    get: (path: string) => request(app).get(base + path).set(headers),
    del: (path: string) => request(app).delete(base + path).set(headers),
  };
}

describe('Books attachments', () => {
  it('binds files and links to an existing journal and checks access on every read and deletion', async () => {
    const c = await company(), other = await company();
    const accounts = (await c.get('/ledger/accounts').expect(200)).body.accounts;
    const account = (kind: string) => accounts.find((row: { controlKind: string }) => row.controlKind === kind).id;
    const entry = (await c.post('/ledger/entries', { journalCode: 'JV', date: '2026-12-19', narration: 'Test entry',
      lines: [{ ledgerAccountId: account('AR'), debit: 19.41 }, { ledgerAccountId: account('SALES'), credit: 19.41 }],
    }).expect(201)).body.entry;
    const target = { entityType: 'journal', entityId: entry.id, branchId: c.branchId };
    const path = '/attachments';
    const data = Buffer.from('Journal evidence');
    const file = { ...target, kind: 'file', name: 'note.txt', mimeType: 'text/plain', data: data.toString('base64') };
    const { attachment } = (await c.post(path, file).expect(201)).body;
    expect(attachment.sizeBytes).toBe(data.length);
    expect(attachment.storageKey).toBeUndefined();
    const link = { ...target, kind: 'link', name: 'Evidence', url: 'https://example.com/evidence' };
    await c.post(path, link).expect(201);
    const list = (await c.get(path).query(target).expect(200)).body.attachments;
    expect(list).toHaveLength(2);
    expect(list[0].fileData).toBeUndefined();
    const saved = path + '/' + attachment.id;
    const read = await c.get(saved + '/file').expect(200);
    expect(read.text).toBe(data.toString());
    expect(read.headers['content-disposition']).toContain('attachment');
    await other.get(saved + '/file').expect(404);
    await other.del(saved).expect(404);
    await other.post(path, { ...file, branchId: other.branchId }).expect(404);
    await c.get(path).query({ ...target, branchId: other.branchId }).expect(403);
    await c.post(path, { ...file, entityId: '1' }).expect(404);
    await c.post(path, { ...file, mimeType: 'application/pdf' }).expect(400);
    await c.post(path, { ...file, entityType: 'constructor' }).expect(400);
    await c.post(path, { ...link, url: 'javascript:void(0)' }).expect(400);
    await c.del(saved).expect(200);
    await c.get(saved + '/file').expect(404);
    expect((await c.get(path).query(target).expect(200)).body.attachments).toHaveLength(1);
  });
});
