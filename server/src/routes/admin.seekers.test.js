import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// Addendum A admin reads: the three seeker-child routes all run through the
// shared seekerChildRead helper — the same uuid 404 guard, the same
// `where seeker_id = $1` shape.
vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';
import { makeApp } from '../__tests__/helpers/app.js';

const app = makeApp();

const ADMIN = '44444444-4444-4444-4444-444444444444';
const SEEKER = '11111111-1111-1111-1111-111111111111';

beforeEach(() => { reset(); resetAuth(); });

const asAdmin = () => loginAs({ id: ADMIN, role: 'super-admin' });
const get = (path, token) => request(app).get(`/api${path}`).set('Cookie', token);

describe('shared seekerChildRead helper', () => {
  it('education still answers with the same shape through the helper', async () => {
    const rows = [{ id: 9, seeker_id: SEEKER, level: 'College', school: 'PUP Santa Maria', field: 'BSIT', start_year: 2018, end_year: 2022 }];
    on((sql) => sql.includes('from education where seeker_id = $1'), () => ({ rows }));
    const res = await get(`/admin/seekers/${SEEKER}/education`, asAdmin());
    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows);
    expect(callsOf(/from education where seeker_id = \$1/)[0].sql).toContain('order by id desc');
  });

  it('experience reads work_experience and employment reads employment_history', async () => {
    on((sql) => sql.includes('from work_experience where seeker_id = $1'), () => ({ rows: [{ id: 1, company: 'Acme', position: 'Dev' }] }));
    on((sql) => sql.includes('from employment_history where seeker_id = $1'), () => ({ rows: [{ id: 'e-1', employer_name: 'Acme', position: 'Dev', is_current: true }] }));
    const a = await get(`/admin/seekers/${SEEKER}/experience`, asAdmin());
    const b = await get(`/admin/seekers/${SEEKER}/employment`, asAdmin());
    expect(a.body).toEqual([{ id: 1, company: 'Acme', position: 'Dev' }]);
    expect(b.body).toEqual([{ id: 'e-1', employer_name: 'Acme', position: 'Dev', is_current: true }]);
  });
});
