import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// BH-37: `remarks` is PESO moderation feedback, not public job data. The list
// (`j.*`), detail (`j.*`) and by-ids payloads must drop it for anonymous,
// seeker and unrelated-employer callers; the owning employer and a super-admin
// keep it (the employer card branch already opts in deliberately).
vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';
import { makeApp } from '../__tests__/helpers/app.js';

const SEEKER = '11111111-1111-1111-1111-111111111111';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const OTHER_EMPLOYER = '33333333-3333-3333-3333-333333333333';
const ADMIN = '44444444-4444-4444-4444-444444444444';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REMARKS = 'Add the salary range and your office address — PESO review note.';

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const row = (extra = {}) => ({
  id: JOB, title: 'Encoder', status: 'published', company_id: EMPLOYER,
  employer_status: 'active', accreditation_status: 'approved', deadline: null,
  company_name: 'Acme', logo_path: null, logo_updated_at: null,
  remarks: REMARKS, ...extra,
});

const LIST_COUNT = /select count\(\*\)::int c from job_vacancies/;
const LIST_PAGE = /select j\.\*, e\.company_name/;
const stubList = () => {
  on(LIST_COUNT, () => ({ rows: [{ c: 1 }] }));
  on(LIST_PAGE, () => ({ rows: [row()] }));
};

const DETAIL = /from job_vacancies j\s+left join employers/;
const stubDetail = () => on(DETAIL, () => ({ rows: [row()] }));

const BY_IDS = /any\(\$1::uuid\[\]\)/;
const stubByIds = () => on(BY_IDS, () => ({ rows: [row()] }));

const EMPLOYER_COUNT = /select count\(\*\)::int c from job_vacancies j left join employers/;
const EMPLOYER_PAGE = /applicant_count/;
const stubEmployerJobs = () => {
  on(EMPLOYER_COUNT, () => ({ rows: [{ c: 1 }] }));
  on(/count\(\*\) filter \(where status =/, () => ({ rows: [{ total: 1, published: 1, closed: 0, draft: 0 }] }));
  on(EMPLOYER_PAGE, () => ({ rows: [{ ...row(), applicant_count: 0 }] }));
};

describe('BH-37 — GET /jobs hides PESO remarks from non-owners', () => {
  it('anonymous rows carry no remarks key', async () => {
    stubList();
    const res = await request(app).get('/api/jobs');
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body.jobs[0], 'remarks')).toBe(false);
  });

  it('a job-seeker row carries no remarks key', async () => {
    stubList();
    const res = await request(app).get('/api/jobs').set('Cookie', loginAs({ id: SEEKER, role: 'job-seeker' }));
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body.jobs[0], 'remarks')).toBe(false);
  });

  it('the owning employer keeps remarks', async () => {
    stubList();
    const res = await request(app).get('/api/jobs').set('Cookie', loginAs({ id: EMPLOYER, role: 'employer' }));
    expect(res.status).toBe(200);
    expect(res.body.jobs[0].remarks).toBe(REMARKS);
  });

  it('a super-admin keeps remarks', async () => {
    stubList();
    const res = await request(app).get('/api/jobs?status=published').set('Cookie', loginAs({ id: ADMIN, role: 'super-admin' }));
    expect(res.status).toBe(200);
    expect(res.body.jobs[0].remarks).toBe(REMARKS);
  });

  it('an unrelated employer gets no remarks key', async () => {
    stubList();
    const res = await request(app).get('/api/jobs').set('Cookie', loginAs({ id: OTHER_EMPLOYER, role: 'employer' }));
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body.jobs[0], 'remarks')).toBe(false);
  });
});

describe('BH-37 — GET /jobs/:id hides PESO remarks from non-owners', () => {
  it('anonymous detail carries no remarks key', async () => {
    stubDetail();
    const res = await request(app).get(`/api/jobs/${JOB}`);
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body, 'remarks')).toBe(false);
  });

  it('the owning employer keeps remarks', async () => {
    stubDetail();
    const res = await request(app).get(`/api/jobs/${JOB}`).set('Cookie', loginAs({ id: EMPLOYER, role: 'employer' }));
    expect(res.status).toBe(200);
    expect(res.body.remarks).toBe(REMARKS);
  });

  it('a super-admin keeps remarks', async () => {
    stubDetail();
    const res = await request(app).get(`/api/jobs/${JOB}`).set('Cookie', loginAs({ id: ADMIN, role: 'super-admin' }));
    expect(res.status).toBe(200);
    expect(res.body.remarks).toBe(REMARKS);
  });
});

describe('BH-37 — POST /jobs/by-ids never returns remarks', () => {
  it('strips remarks even when the row carries one', async () => {
    stubByIds();
    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [JOB] });
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body.jobs[0], 'remarks')).toBe(false);
  });
});

describe('BH-37 — GET /employers/:id/jobs is remarks-clean for non-owners', () => {
  it('anonymous rows carry no remarks key', async () => {
    stubEmployerJobs();
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`);
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body.data[0], 'remarks')).toBe(false);
  });

  it('an unrelated employer gets no remarks key', async () => {
    stubEmployerJobs();
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`)
      .set('Cookie', loginAs({ id: OTHER_EMPLOYER, role: 'employer' }));
    expect(res.status).toBe(200);
    expect(Object.hasOwn(res.body.data[0], 'remarks')).toBe(false);
  });

  it('the owning employer keeps remarks', async () => {
    stubEmployerJobs();
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`)
      .set('Cookie', loginAs({ id: EMPLOYER, role: 'employer' }));
    expect(res.status).toBe(200);
    expect(res.body.data[0].remarks).toBe(REMARKS);
  });

  it('a super-admin keeps remarks', async () => {
    stubEmployerJobs();
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`)
      .set('Cookie', loginAs({ id: ADMIN, role: 'super-admin' }));
    expect(res.status).toBe(200);
    expect(res.body.data[0].remarks).toBe(REMARKS);
  });
});
