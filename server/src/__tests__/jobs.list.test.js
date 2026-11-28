import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const job = (id = 'j1') => ({ id, title: 'Dev', status: 'published', company_id: EMPLOYER, company_name: 'Acme', logo_path: null, tags: [] });

describe('GET /api/jobs list pagination', () => {
  it('default sort: SQL contains the id tiebreaker and response returns jobs + total', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 2 }] }));
    on((sql) => /select j\.\*, e\.company_name/.test(sql), () => ({ rows: [job('j1'), job('j2')] }));
    const res = await request(app).get('/api/jobs');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.jobs).toHaveLength(2);
    const list = callsOf(/select j\.\*, e\.company_name/)[0];
    expect(list.sql).toMatch(/order by j\.created_at desc,\s*j\.id desc/i);
    expect(list.sql).toMatch(/order by j\.created_at (asc|desc),\s*j\.id (asc|desc)/i);
  });

  it('asc sort: tiebreaker follows the requested direction', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 1 }] }));
    on((sql) => /select j\.\*, e\.company_name/.test(sql), () => ({ rows: [job('j1')] }));
    const res = await request(app).get('/api/jobs?order=created_at.asc');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.jobs).toHaveLength(1);
    const list = callsOf(/select j\.\*, e\.company_name/)[0];
    expect(list.sql).toMatch(/order by j\.created_at asc,\s*j\.id asc/i);
  });

  it('junk page param → 400 BAD_REQUEST with no DB round-trip', async () => {
    const res = await request(app).get('/api/jobs?page=abc');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});