import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';

const app = buildApp().listen(0);
afterAll(() => new Promise<void>((done) => app.close(() => done())));

type Session = { token: string; orgId: string; branchId: string };
const auth = (session: Session) => ({
  Authorization: `Bearer ${session.token}`,
  'x-org-id': session.orgId,
  'x-branch-id': session.branchId,
});
async function createCompany(): Promise<Session> {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const signup = await request(app).post('/api/auth/signup')
    .send({ email: `attach-${unique}@example.com`, password: 'Passw0rd!23', name: 'Attachment owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Attachment Co ${unique}`, state: 'Karnataka' }).expect(200);
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
}

let owner: Session;
let other: Session;
beforeAll(async () => { owner = await createCompany(); other = await createCompany(); }, 60_000);

describe('entry attachments', () => {
  it('stores a file and cloud link against an entry, with private download and company isolation', async () => {
    const path = `/api/orgs/${owner.orgId}/attachments`;
    const target = { entityType: 'journal', entityId: 'journal-123', branchId: owner.branchId };
    const file = await request(app).post(path).set(auth(owner)).send({
      ...target, kind: 'file', name: 'source.pdf', mimeType: 'application/pdf',
      data: Buffer.from('%PDF-1.4\ntest').toString('base64'),
    }).expect(201);
    const link = await request(app).post(path).set(auth(owner)).send({
      ...target, kind: 'link', name: 'Drive copy', url: 'https://drive.google.com/example',
    }).expect(201);
    expect(file.body.attachment).not.toHaveProperty('fileData');
    expect(link.body.attachment.linkUrl).toBe('https://drive.google.com/example');

    const listed = await request(app).get(path).set(auth(owner)).query(target).expect(200);
    expect(listed.body.attachments.map((row: { id: string }) => row.id)).toEqual([file.body.attachment.id, link.body.attachment.id]);
    const downloaded = await request(app).get(`${path}/${file.body.attachment.id}/file`).set(auth(owner)).expect(200);
    expect(downloaded.headers['content-disposition']).toContain('source.pdf');
    expect(downloaded.body.toString()).toBe('%PDF-1.4\ntest');

    await request(app).get(`${path}/${file.body.attachment.id}/file`).set(auth(other)).expect(403);
    await request(app).get(`/api/orgs/${other.orgId}/attachments/${file.body.attachment.id}/file`).set(auth(other)).expect(404);
    await request(app).delete(`${path}/${file.body.attachment.id}`).set(auth(owner)).expect(200);
    await request(app).get(`${path}/${file.body.attachment.id}/file`).set(auth(owner)).expect(404);
  });

  it('rejects unsafe URLs and unsupported file types', async () => {
    const path = `/api/orgs/${owner.orgId}/attachments`;
    const target = { entityType: 'journal', entityId: 'journal-124', branchId: owner.branchId };
    await request(app).post(path).set(auth(owner)).send({ ...target, kind: 'link', name: 'Bad', url: 'javascript:alert(1)' }).expect(400);
    await request(app).post(path).set(auth(owner)).send({ ...target, kind: 'file', name: 'page.html', mimeType: 'text/html', data: Buffer.from('<script></script>').toString('base64') }).expect(400);
  });

  it('keeps company-wide master attachments under the master record', async () => {
    const path = `/api/orgs/${owner.orgId}/attachments`;
    const target = { entityType: 'customer', entityId: 'customer-1', branchId: '*' };
    await request(app).post(path).set(auth(owner)).send({ ...target, kind: 'link', name: 'Contract', url: 'https://example.com/contract.pdf' }).expect(201);
    const listed = await request(app).get(path).set(auth(owner)).query(target).expect(200);
    expect(listed.body.attachments).toHaveLength(1);
    await request(app).get(`/api/orgs/${other.orgId}/attachments`).set(auth(other)).query(target).expect(200)
      .then((response) => expect(response.body.attachments).toEqual([]));
  });
});
