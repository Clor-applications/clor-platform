import { afterEach, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { httpLimits, poolOptions } from '../utils/runtimeLimits.js';
import { requestId } from '../utils/log.js';
import { errorHandler, notFound } from '../middleware/errors.js';
import { check } from '../middleware/validate.js';
import jwt from 'jsonwebtoken';
import { portalReply } from '../utils/portalCookie.js';
import { setRefreshCookie } from '../utils/refreshCookie.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('honours SQL URL limits and preserves schema and credentials', () => {
  const url = 'postgresql://user:p%40ss@localhost/app?schema=people&connection_limit=2';
  expect(poolOptions(url, {})).toEqual({});
  const configured = poolOptions(url, { DB_CONNECTION_LIMIT: '5', DB_POOL_TIMEOUT_SECONDS: '12' });
  const db = new URL(configured.datasourceUrl!);
  expect(db.password).toBe('p%40ss');
  expect(Object.fromEntries(db.searchParams)).toEqual({ schema: 'people', connection_limit: '2', pool_timeout: '12' });
  expect(() => poolOptions(url, { DB_CONNECTION_LIMIT: '-2' })).toThrow(/DB_CONNECTION_LIMIT/);
});

it('bounds header, body and idle times without accepting a disabled timeout', () => {
  expect(httpLimits({})).toMatchObject({ headersTimeout: 15000, requestTimeout: 120000, idleTimeout: 300000 });
  expect(() => httpLimits({ HTTP_IDLE_TIMEOUT_MS: '0' })).toThrow(/HTTP_IDLE_TIMEOUT_MS/);
  const { idleTimeout, ...limits } = httpLimits({ HTTP_REQUEST_TIMEOUT_MS: '6000', HTTP_IDLE_TIMEOUT_MS: '12000' });
  const server = createServer(limits).setTimeout(idleTimeout);
  expect(server.headersTimeout).toBe(6000);
  expect(server.requestTimeout).toBe(6000);
  expect(server.timeout).toBe(12000);
});

const app = express();
app.use(requestId, express.json());
app.post('/check', check({ body: z.object({ name: z.string() }) }), (_req, res) => res.sendStatus(204));
app.get('/duplicate', () => { throw Object.assign(new Error('private'), { name: 'PrismaClientKnownRequestError', code: 'P2002' }); });
app.get('/public/invoice/:id', () => { throw Object.assign(new Error('private'), { code: 'RAW_DB_CODE' }); });
app.get('/cookie', (_req, res) => { setRefreshCookie(res, 'new-cookie'); res.end(); });
app.post('/employee-cookie', (req, res) => {
  const token = jwt.sign({ sid: 'test-device' }, 'test-only', { expiresIn: '1h' });
  res.json(portalReply(req, res, token, 'test-device'));
});
app.use(notFound);
app.use(errorHandler);

it('gives stable public error codes without leaking driver details', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  expect((await request(app).post('/check').type('json').send('{').expect(400)).body.code).toBe('INVALID_JSON');
  expect((await request(app).post('/check').send({}).expect(400)).body.code).toBe('VALIDATION_ERROR');
  expect((await request(app).get('/missing').expect(404)).body.code).toBe('NOT_FOUND');
  expect((await request(app).get('/duplicate').expect(409)).body.code).toBe('ALREADY_EXISTS');
  const reply = await request(app).get('/public/invoice/hidden').expect(500);
  expect(reply.body).toMatchObject({ code: 'SERVER_ERROR', requestId: reply.headers['x-request-id'] });
  expect(reply.text).not.toMatch(/private|RAW_DB_CODE/);
});

it('keeps the new cookie and legacy expiry restricted in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const cookies = (await request(app).get('/cookie')).headers['set-cookie'] as unknown as string[];
  expect(cookies).toHaveLength(2);
  expect(cookies[0]).toMatch(/^clor_rt=new-cookie;/);
  expect(cookies[1]).toMatch(/^neev_rt=;/);
  for (const cookie of cookies) {
    expect(cookie).toContain('Path=/api/auth;');
    expect(cookie).toContain('HttpOnly; Secure; SameSite=Strict');
  }
});

it('omits sensitive path, query and exception values from development diagnostics', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await request(app).get('/public/invoice/secret-path?q=secret-query').expect(500);
  const output = JSON.stringify(log.mock.calls);
  expect(output).toContain('/public/invoice/[token]');
  expect(output).not.toMatch(/secret-|private|RAW_DB_CODE/);
});

it('limits the production employee credential to HTTPS portal requests', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const response = await request(app).post('/employee-cookie').set('X-Portal-Session', 'start').expect(200);
  expect(response.body).toEqual({ sessionId: 'test-device' });
  expect(String(response.headers['set-cookie'])).toMatch(/^clor_portal=.*Path=\/api\/portal;.*HttpOnly; Secure; SameSite=Strict/);
});
