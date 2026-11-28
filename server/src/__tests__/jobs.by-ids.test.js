import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';
import { JOB_CARD_COLS } from '../routes/jobs.js';

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

// POST /jobs/by-ids answers with card rows + requirements (saved-mode needs the
// Experience: line for its filter). The mocked pool cannot execute SQL, so the
// contract is pinned structurally: the select list, the visibility where
// clause, the deduped parameter, and the embed.
const BY_IDS_SQL = /^select j\.id, j\.title[^\n]*j\.requirements/;
const cardJob = (id = uuid(1)) => ({
  id, title: 'Dev', field: 'IT', office: 'Main', skills: [], tags: [],
  location: 'Guyong, Santa Maria, Bulacan', employment_type: 'Full-time',
  work_arrangement: 'On-site', salary_min: 10000, salary_max: 18000,
  vacancies: 1, deadline: null, created_at: '2026-01-01T00:00:00.000Z',
  status: 'published', company_id: EMPLOYER, requirements: 'Experience: 2 years\nDegree',
  experience_label: '2 years', company_name: 'Acme', logo_path: null,
});
const stubRows = (rows) => on(BY_IDS_SQL, () => ({ rows }));

describe('POST /api/jobs/by-ids (ADR-065)', () => {
  it('returns card rows plus requirements for published ids', async () => {
    stubRows([cardJob()]);

    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [uuid(1)] });
    expect(res.status).toBe(200);
    const page = callsOf(BY_IDS_SQL)[0];
    expect(page.sql).toContain(`select ${JOB_CARD_COLS}, j.requirements`);
    expect(page.sql).not.toMatch(/j\.\*/);
    expect(page.sql).not.toMatch(/j\.(description|benefits|instructions)\b/);

    const row = res.body.jobs[0];
    expect(row.requirements).toContain('Experience: 2 years');
    expect(row.experience_label).toBe('2 years');
    expect(row.employers).toMatchObject({ id: EMPLOYER, company_name: 'Acme' });
    expect(row).not.toHaveProperty('description');
  });

  it('hides unpublished and expired jobs — a since-expired saved id yields no row', async () => {
    stubRows([]); // the real query filters both out, so a stale saved id returns nothing

    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [uuid(2), uuid(3)] });
    expect(res.status).toBe(200);
    expect(res.body.jobs).toEqual([]);
    const page = callsOf(BY_IDS_SQL)[0];
    expect(page.sql).toContain("j.status = 'published'");
    expect(page.sql).toContain('(j.deadline is null or j.deadline >= current_date)');
  });

  it('returns an empty list for zero ids with no DB round-trip', async () => {
    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ jobs: [] });
    expect(callsOf(/select/)).toHaveLength(0);
  });

  it('rejects more than 500 ids with no DB round-trip', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => uuid(i));
    const res = await request(app).post('/api/jobs/by-ids').send({ ids });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/select/)).toHaveLength(0);
  });

  it('rejects a non-uuid id with 400', async () => {
    for (const body of [{ ids: ['not-a-uuid'] }, { ids: [uuid(1), 'nope'] }, { ids: 'nope' }, {}]) {
      const res = await request(app).post('/api/jobs/by-ids').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    }
    expect(callsOf(/select/)).toHaveLength(0);
  });

  it('accepts duplicate ids once', async () => {
    stubRows([cardJob()]);

    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [uuid(1), uuid(1), uuid(1)] });
    expect(res.status).toBe(200);
    expect(res.body.jobs).toHaveLength(1);
    expect(callsOf(BY_IDS_SQL)[0].params[0]).toEqual([uuid(1)]);
  });

  it('orders by created_at desc with the id tiebreaker', async () => {
    stubRows([cardJob()]);

    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [uuid(1)] });
    expect(res.status).toBe(200);
    expect(callsOf(BY_IDS_SQL)[0].sql).toMatch(/order by j\.created_at desc,\s*j\.id desc/i);
    expect(callsOf(BY_IDS_SQL)[0].sql).toMatch(/j\.id = any\(\$1::uuid\[\]\)/);
  });
});
