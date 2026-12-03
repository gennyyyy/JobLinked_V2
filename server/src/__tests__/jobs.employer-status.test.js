import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

// BH-06/29 (D4): public job surfaces require the employer to be active and
// accredited. The visibility rule is enforced in SQL on every public query
// (list / by-ids / employer profile / apply / AI pool) and in canViewJob for
// the detail route (pinned by jobs.visibility.test.js unit cases).
//
// The fake pool never executes SQL, so these tests assert the emitted
// statements: the exact employer predicate on every public branch, its absence
// for super-admin/owner surfaces, and the accreditation status feeding `embed`.
vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';
import aiMatchRoutes from '../routes/aiMatch.js';

const SEEKER = '11111111-1111-1111-1111-111111111111';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const ADMIN = '44444444-4444-4444-4444-444444444444';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const ACTIVE = "e.status = 'active'";
const APPROVED = "e.accreditation_status = 'approved'";
const GATE = `${ACTIVE} and ${APPROVED}`;

const app = makeApp();
// aiMatch is not in makeApp (the production createApp mounts it); a local app
// with just that router reads the same mocked pool/auth.
const aiApp = express();
aiApp.use(express.json());
aiApp.use('/api', aiMatchRoutes);

beforeEach(() => { reset(); resetAuth(); });

const jobRow = (extra = {}) => ({
  id: JOB, title: 'Encoder', status: 'published', company_id: EMPLOYER,
  company_name: 'Acme', logo_path: null, logo_updated_at: null,
  employer_status: 'active', accreditation_status: 'approved', tags: [], ...extra,
});

const stubList = (rows = []) => {
  on(/select count\(\*\)::int c from job_vacancies/, () => ({ rows: [{ c: rows.length }] }));
  on(/^select j\.\*, e\.company_name/, () => ({ rows }));
};

describe('GET /api/jobs employer gate (BH-06)', () => {
  it('anonymous callers get the active + approved predicate on the count and the page', async () => {
    stubList();

    const res = await request(app).get('/api/jobs');

    expect(res.status).toBe(200);
    const count = callsOf(/select count\(\*\)::int c from job_vacancies/)[0];
    const page = callsOf(/^select j\.\*, e\.company_name/)[0];
    expect(count.sql).toContain(GATE);
    expect(page.sql).toContain(GATE);
    // The public select must not carry e.status: it would collide with j.status.
    expect(page.sql).not.toMatch(/, e\.status\b/);
    // Only the accreditation status rides along, feeding the embed.
    expect(page.sql).toContain('e.accreditation_status');
  });

  it('a job-seeker is gated the same way, including cards', async () => {
    stubList();
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });

    const res = await request(app).get('/api/jobs?fields=card').set('Cookie', token);

    expect(res.status).toBe(200);
    expect(callsOf(/select count\(\*\)::int c from job_vacancies/)[0].sql).toContain(GATE);
    expect(callsOf(/^select j\.id, j\.title/)[0].sql).toContain(GATE);
  });

  it('leaves the super-admin ledger unfiltered (they keep full visibility)', async () => {
    stubList();
    const token = loginAs({ id: ADMIN, role: 'super-admin' });

    const res = await request(app).get('/api/jobs?status=published').set('Cookie', token);

    expect(res.status).toBe(200);
    const count = callsOf(/select count\(\*\)::int c from job_vacancies/)[0];
    const page = callsOf(/^select j\.\*, e\.company_name/)[0];
    expect(count.sql).not.toContain(APPROVED);
    expect(page.sql).not.toContain(APPROVED);
    expect(page.sql).not.toContain(ACTIVE);
  });
});

describe('POST /api/jobs/by-ids employer gate (BH-06)', () => {
  const BY_IDS_SQL = /^select j\.id, j\.title[^\n]*j\.requirements/;

  it('filters saved ids through the employer gate and embeds the accreditation status', async () => {
    on(BY_IDS_SQL, () => ({ rows: [jobRow({ requirements: 'Experience: 2 years' })] }));

    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [JOB] });

    expect(res.status).toBe(200);
    const page = callsOf(BY_IDS_SQL)[0];
    expect(page.sql).toContain(GATE);
    expect(page.sql).toContain('e.accreditation_status');
  });
});

describe('GET /api/jobs/:id employer gate (BH-06, canViewJob)', () => {
  const stubLoad = (row) => on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [row] }));

  it('404s a published job whose employer is suspended', async () => {
    stubLoad(jobRow({ employer_status: 'suspended' }));

    const res = await request(app).get(`/api/jobs/${JOB}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('404s a published job whose employer is not approved', async () => {
    stubLoad(jobRow({ accreditation_status: 'pending' }));

    const res = await request(app).get(`/api/jobs/${JOB}`);

    expect(res.status).toBe(404);
  });

  it('lets a super-admin read it anyway', async () => {
    stubLoad(jobRow({ employer_status: 'suspended' }));
    const token = loginAs({ id: ADMIN, role: 'super-admin' });

    const res = await request(app).get(`/api/jobs/${JOB}`).set('Cookie', token);

    expect(res.status).toBe(200);
    expect(res.body.employers.accreditation_status).toBe('approved');
  });

  it('lets the owning employer read their own active, accredited job', async () => {
    stubLoad(jobRow());
    const token = loginAs({ id: EMPLOYER, role: 'employer' });

    const res = await request(app).get(`/api/jobs/${JOB}`).set('Cookie', token);

    expect(res.status).toBe(200);
  });

  it('loads the employer columns the gate reads', async () => {
    stubLoad(jobRow());

    await request(app).get(`/api/jobs/${JOB}`);

    const load = callsOf(/e\.logo_path, i\.updated_at as logo_updated_at/)[0];
    expect(load.sql).toContain('e.status as employer_status');
    expect(load.sql).toContain('e.accreditation_status');
  });
});

describe('GET /api/employers/:id/jobs employer gate (BH-06)', () => {
  const PAGE_COUNT = /select count\(\*\)::int c from job_vacancies/;
  const SIDEBAR_COUNT = /count\(\*\) filter \(where status =/;
  const PAGE = /^select j\./;
  const stubEmployerList = () => {
    on(PAGE_COUNT, () => ({ rows: [{ c: 0 }] }));
    on(SIDEBAR_COUNT, () => ({ rows: [{ total: 0, published: 0, closed: 0, draft: 0 }] }));
    on(PAGE, () => ({ rows: [] }));
  };

  it('gates the public profile listing', async () => {
    stubEmployerList();

    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`);

    expect(res.status).toBe(200);
    expect(callsOf(PAGE_COUNT)[0].sql).toContain(GATE);
    expect(callsOf(PAGE)[0].sql).toContain(GATE);
    // The card select feeds embed with the accreditation status.
    expect(callsOf(PAGE)[0].sql).toContain('e.accreditation_status');
  });

  it('leaves the owner listing (and its counts) ungated', async () => {
    stubEmployerList();
    const token = loginAs({ id: EMPLOYER, role: 'employer' });

    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`).set('Cookie', token);

    expect(res.status).toBe(200);
    expect(callsOf(PAGE_COUNT)[0].sql).not.toContain(APPROVED);
    expect(callsOf(PAGE)[0].sql).not.toContain(APPROVED);
    expect(callsOf(SIDEBAR_COUNT)[0].sql).not.toContain(APPROVED);
  });
});

describe('POST /api/applications employer gate (BH-06)', () => {
  const publishJob = () => on((sql) => /from job_vacancies where id = \$1/.test(sql),
    () => ({ rows: [{ id: JOB, title: 'Dev', status: 'published', company_id: EMPLOYER }] }));

  it('the INSERT…SELECT guard also requires an active, approved employer', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    publishJob();
    on(/insert into job_applications/, () => ({ rows: [{ id: APP, job_id: JOB, seeker_id: SEEKER, status: 'Applied' }] }));

    const res = await request(app).post('/api/applications').set('Cookie', token).send({ job_id: JOB });

    expect(res.status).toBe(201);
    const insert = callsOf(/insert into job_applications/)[0];
    expect(insert.sql).toContain(
      "exists (select 1 from employers e2 where e2.id = job_vacancies.company_id and e2.status = 'active' and e2.accreditation_status = 'approved')");
    // Still the same atomic statement — the deadline/gate checks never move to JS.
    expect(insert.sql).toContain('current_date');
  });

  it('a guarded-out insert (suspended/revoked employer) answers the not-accepted 400', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    publishJob();
    on(/insert into job_applications/, () => ({ rows: [] }));

    const res = await request(app).post('/api/applications').set('Cookie', token).send({ job_id: JOB });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toMatch(/not accepting applications/i);
    // The deadline wording stays (the row guard cannot tell which clause failed).
    expect(res.body.error.message).toMatch(/deadline/i);
  });
});

describe('POST /api/ai/job-match employer gate (BH-06)', () => {
  it('the candidate pool query excludes inactive or unaccredited employers', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on(/from job_seekers where id = \$1/, () => ({
      rows: [{ skills: [], barangay_district: '', preferred_position: '' }],
    }));
    on(/from job_vacancies j/, () => ({ rows: [] }));

    const res = await request(aiApp).post('/api/ai/job-match').set('Cookie', token)
      .send({ prompt: 'anything', candidateIds: [JOB] });

    expect(res.status).toBe(200);
    const pool = callsOf(/from job_vacancies j/)[0];
    expect(pool.sql).toContain(GATE);
  });
});

describe('job embed accreditation status (BH-29)', () => {
  const BY_IDS_SQL = /^select j\.id, j\.title[^\n]*j\.requirements/;

  it('carries employers.accreditation_status on by-ids rows', async () => {
    on(BY_IDS_SQL, () => ({ rows: [
      jobRow({ requirements: null, accreditation_status: 'approved' }),
      jobRow({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', requirements: null, accreditation_status: null }),
    ] }));

    const res = await request(app).post('/api/jobs/by-ids').send({ ids: [JOB] });

    expect(res.body.jobs.map((j) => j.employers.accreditation_status)).toEqual(['approved', null]);
  });

  it('carries it on the public detail payload', async () => {
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [jobRow({ accreditation_status: 'revoked' })] }));

    const res = await request(app).get(`/api/jobs/${JOB}`);

    // The row is not public (revoked) — the embed is asserted on the admin read.
    expect(res.status).toBe(404);
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    const admin = await request(app).get(`/api/jobs/${JOB}`).set('Cookie', token);
    expect(admin.status).toBe(200);
    expect(admin.body.employers.accreditation_status).toBe('revoked');
  });
});
