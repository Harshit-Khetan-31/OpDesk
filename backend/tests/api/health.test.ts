import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app/app.js';
import { env } from '../../app/config/env.js';
import { appPool, closePools } from '../../app/db/pool.js';

const app = createApp();

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closePools();
});

describe('GET /health', () => {
  it('runs against the test database', () => {
    expect(env.NODE_ENV).toBe('test');
  });

  it('returns 200 { ok: true, db: "up", version } when the database answers', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: 'up', version: expect.stringMatching(/^\d+\.\d+\.\d+$/) });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns 503 { ok: false, db: "down" } when the database query fails', async () => {
    vi.spyOn(appPool, 'query').mockRejectedValueOnce(new Error('connection refused') as never);
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ ok: false, db: 'down' });
  });
});

describe('unknown routes', () => {
  it('returns 404 in the contract error shape', async () => {
    const res = await request(app).get('/no-such-route');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'not_found', message: 'Not found.' } });
  });

  it('returns 400 invalid for malformed JSON', async () => {
    const res = await request(app).post('/health').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid');
  });
});
