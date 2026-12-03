// BH-02 / D1: employer_notes is INTERNAL to the employer/admin. The seeker
// surfaces (GET /applications/mine and the RA 10173 data export) must never
// carry it; the employer surfaces still do.
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { err } from '../util.js';

vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });
// Nothing on these paths touches the disk; the import just needs to resolve.
vi.mock('../upload.js', () => ({ uploadDir: '/uploads' }));

import { on, reset } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';
import applicationsRoutes from './applications.js';
import accountRoutes from './account.js';

const SEEKER = '11111111-1111-1111-1111-111111111111';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use('/api', applicationsRoutes, accountRoutes);
app.use('/api', (_req, res) => err(res, 404, 'NOT_FOUND', 'Route not found'));
// eslint-disable-next-line no-unused-vars
app.use((e, _req, res, _next) => err(res, 500, 'INTERNAL', 'Something went wrong'));

beforeEach(() => { reset(); resetAuth(); });

// The seeded application row, as the DB stores it: one row that carries the
// internal note. Postgres only returns the columns the SELECT names, so the
// fake projects the row by the emitted select list — `a.*` returns every
// column, an explicit list returns exactly those. That is what makes the
// response assertions meaningful rather than a restatement of the fixture.
const FULL_ROW = {
  id: APP,
  job_id: JOB,
  seeker_id: SEEKER,
  status: 'Interview',
  applied_at: '2026-11-20T00:00:00.000Z',
  updated_at: '2026-11-21T00:00:00.000Z',
  interview_at: '2026-12-01T09:00:00.000Z',
  interview_instructions: 'PESO Office, Ground Floor',
  employer_notes: 'internal only',
  job: { id: JOB, title: 'Dev', employers: { id: EMPLOYER, company_name: 'Acme' } },
  history: [{ status: 'Applied', changed_at: '2026-11-20T00:00:00.000Z' }],
};

const project = (sql, row) => Object.fromEntries(Object.entries(row)
  .filter(([k]) => /\ba\.\*/.test(sql) || new RegExp(`\\b${k}\\b`).test(sql)));

describe('seeker-facing application payloads (BH-02, D1)', () => {
  it('GET /applications/mine returns the seeker-safe projection without employer_notes', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on((sql) => /as job\b/.test(sql) && /where a\.seeker_id = \$1/.test(sql),
      (_params, sql) => ({ rows: [project(sql, FULL_ROW)] }));

    const res = await request(app).get('/api/applications/mine').set('Cookie', token);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).not.toHaveProperty('employer_notes');
    // The projection still carries everything the seeker UI and the ownership
    // checks read.
    for (const key of ['id', 'job_id', 'seeker_id', 'status', 'applied_at',
      'updated_at', 'interview_at', 'interview_instructions', 'job', 'history']) {
      expect(res.body[0]).toHaveProperty(key);
    }
    expect(res.body[0].history).toEqual(FULL_ROW.history);
  });

  it('GET /applications/company/:companyId still returns employer_notes to the employer', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    on((sql) => /as job\b/.test(sql) && /where j\.company_id = \$1/.test(sql),
      (_params, sql) => ({ rows: [project(sql, FULL_ROW)] }));

    const res = await request(app).get(`/api/applications/company/${EMPLOYER}`).set('Cookie', token);

    expect(res.status).toBe(200);
    expect(res.body[0].employer_notes).toBe('internal only');
  });

  it('GET /account/export omits employer_notes from the applications entries', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on((sql) => /as job_title/.test(sql), (_params, sql) => ({
      rows: [project(sql, {
        id: APP,
        job_title: 'Dev',
        company_name: 'Acme',
        status: 'Interview',
        applied_at: '2026-11-20T00:00:00.000Z',
        interview_at: '2026-12-01T09:00:00.000Z',
        interview_instructions: 'PESO Office, Ground Floor',
        employer_notes: 'internal only',
        status_history: [{ status: 'Applied', remarks: null, changed_at: '2026-11-20T00:00:00.000Z' }],
      })],
    }));

    const res = await request(app).get('/api/account/export').set('Cookie', token);

    expect(res.status).toBe(200);
    expect(res.body.applications).toHaveLength(1);
    expect(res.body.applications[0]).not.toHaveProperty('employer_notes');
    // Still the full data-subject record otherwise.
    expect(res.body.applications[0]).toMatchObject({
      job_title: 'Dev',
      status: 'Interview',
      interview_at: '2026-12-01T09:00:00.000Z',
      interview_instructions: 'PESO Office, Ground Floor',
    });
  });
});
