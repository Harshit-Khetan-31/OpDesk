// requestId, validate(zod) and errorHandler, on a small Express app wired like app.ts, plus the SQL loader.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../app/app.js';
import { createSqlLoader } from '../../app/db/sql.js';
import { AppError } from '../../app/lib/errors.js';
import { errorHandler, notFoundHandler } from '../../app/middleware/errorHandler.js';
import { requestId } from '../../app/middleware/requestId.js';
import { validate, validated } from '../../app/middleware/validate.js';
import { logger } from '../../app/lib/logger.js';
import { pinoHttp } from 'pino-http';

const Params = z.object({ id: z.string().regex(/^[1-9][0-9]*$/, 'Not an id') });
const Query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25) });
const Body = z.object({
  fullName: z.string().trim().min(2, 'Enter the full name'),
  phone: z.string().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit Indian mobile number'),
  address: z.object({ pincode: z.string().length(6, 'Pincode has 6 digits') }).optional(),
});

function testApp() {
  const app = express();
  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => req.requestId }));
  app.use(express.json());
  app.post('/things/:id', validate({ params: Params, query: Query, body: Body }), (req, res) => {
    res.json({
      params: validated<typeof Params>(req, 'params'),
      query: validated<typeof Query>(req, 'query'),
      body: validated<typeof Body>(req, 'body'),
    });
  });
  app.get('/app-error', () => {
    throw new AppError(403, 'forbidden', 'Not allowed.');
  });
  app.get('/async-pg-error', async () => {
    await Promise.resolve();
    throw Object.assign(new Error('duplicate key value violates unique constraint "x"'), { code: '23505' });
  });
  app.get('/crash', () => {
    throw new Error('internal detail that must not leak');
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = testApp();
const good = { fullName: '  Asha Kulkarni ', phone: '9822012345' };

describe('validate()', () => {
  it('passes parsed, coerced values to the handler', async () => {
    const res = await request(app).post('/things/42?limit=10').send(good);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      params: { id: '42' },
      query: { limit: 10 },
      body: { fullName: 'Asha Kulkarni', phone: '9822012345' },
    });
  });

  it('applies defaults', async () => {
    const res = await request(app).post('/things/42').send(good);
    expect(res.body.query).toEqual({ limit: 25 });
  });

  it('collects every failing field across params, query and body into one 400', async () => {
    const res = await request(app)
      .post('/things/abc?limit=500')
      .send({ fullName: 'A', phone: '12345', address: { pincode: '41' } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.message).toBe('Check the highlighted fields.');
    expect(res.body.error.fields).toEqual({
      id: 'Not an id',
      limit: expect.any(String),
      fullName: 'Enter the full name',
      phone: 'Enter a 10-digit Indian mobile number',
      'address.pincode': 'Pincode has 6 digits',
    });
  });

  it('treats a missing body as {} so each required field is reported', async () => {
    const res = await request(app).post('/things/1');
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['fullName', 'phone']);
  });
});

describe('errorHandler', () => {
  it('sends an AppError in the contract shape', async () => {
    const res = await request(app).get('/app-error');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: { code: 'forbidden', message: 'Not allowed.' } });
  });

  it('maps a rejected async handler with a Postgres error (Express 5 forwards rejections)', async () => {
    const res = await request(app).get('/async-pg-error');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: 'conflict', message: 'That record already exists.' } });
  });

  it('hides unknown errors behind 500 internal', async () => {
    const res = await request(app).get('/crash');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'internal', message: 'Something went wrong.' } });
    expect(JSON.stringify(res.body)).not.toContain('internal detail');
  });

  it('answers malformed JSON with 400 invalid and unknown routes with 404', async () => {
    const bad = await request(app).post('/things/1').set('Content-Type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid');
    const missing = await request(app).get('/nope');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: { code: 'not_found', message: 'Not found.' } });
  });

  it('answers an oversized body with 413 (the real app limits JSON to 100 kB)', async () => {
    const res = await request(createApp())
      .post('/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ x: 'a'.repeat(120_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('invalid');
  });
});

describe('requestId', () => {
  it('generates a UUID and returns it as X-Request-Id', async () => {
    const res = await request(app).get('/nope');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('keeps a client-sent UUID', async () => {
    const id = '3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a9b';
    const res = await request(app).get('/nope').set('X-Request-Id', id);
    expect(res.headers['x-request-id']).toBe(id);
  });

  it('replaces anything that is not a UUID (no log injection)', async () => {
    // (Newlines cannot even be sent: Node's HTTP client rejects them in headers.)
    const res = await request(app).get('/nope').set('X-Request-Id', 'evil" injected="1');
    expect(res.headers['x-request-id']).not.toContain('evil');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('sql() loader', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'opdesk-sql-'));
  mkdirSync(path.join(dir, 'patients'));
  writeFileSync(path.join(dir, 'patients', 'by_id.sql'), '-- by id\nselect * from patients where id = $1;\n');
  writeFileSync(path.join(dir, 'empty.sql'), '   \n');
  const sql = createSqlLoader(dir);

  it('loads db/queries/<name>.sql and caches it', () => {
    const first = sql('patients/by_id');
    expect(first).toContain('where id = $1');
    writeFileSync(path.join(dir, 'patients', 'by_id.sql'), 'changed');
    expect(sql('patients/by_id')).toBe(first);
  });

  it('refuses names that could leave the folder', () => {
    for (const name of ['../secrets', '/etc/passwd', 'patients/../x', 'Patients/ById', 'a.sql', '']) {
      expect(() => sql(name)).toThrow(/invalid query name/);
    }
  });

  it('reports missing and empty files clearly', () => {
    expect(() => sql('patients/nope')).toThrow('no query file db/queries/patients/nope.sql');
    expect(() => sql('empty')).toThrow(/is empty/);
  });
});
