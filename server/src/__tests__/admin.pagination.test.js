import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const SEEKER = '11111111-1111-1111-1111-111111111111';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const OTHER_EMPLOYER = '33333333-3333-3333-3333-333333333333';
const ADMIN = '44444444-4444-4444-4444-444444444444';

const app = makeApp();
const as = (id, role) => loginAs({ id, role });
const adminGet = (path) => request(app).get(`/api${path}`).set('Cookie', as(ADMIN, 'super-admin'));

beforeEach(() => { reset(); resetAuth(); });

// C2 — every admin list endpoint answers the { data, total, page, pageSize }
// envelope with LIMIT/OFFSET in SQL instead of returning whole tables.
describe('C2 — admin list endpoints are paginated', () => {
  it('GET /admin/users: one UNION ALL, sorted and limited in SQL (M2)', async () => {
    on(/select count\(\*\)::int c from \(/, () => ({ rows: [{ c: 7 }] }));
    on(/select t\.role, t\.profile/, () => ({ rows: [{ role: 'employer', profile: { id: EMPLOYER, full_name: 'Ada', created_at: '2026-02-02T00:00:00.000Z' } }] }));
    const res = await adminGet('/admin/users');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [{ id: EMPLOYER, full_name: 'Ada', created_at: '2026-02-02T00:00:00.000Z', role: 'employer' }],
      total: 7, page: 1, pageSize: 25,
    });
    // M2: ORDER BY + LIMIT/OFFSET happen in SQL over the union — rows are no
    // longer fetched whole and sorted in JS.
    const list = callsOf(/select t\.role, t\.profile/)[0];
    expect(list.sql).toContain('union all');
    expect(list.sql).toMatch(/order by t\.created_at desc/);
    expect(list.sql).toMatch(/limit \$\d+ offset \$\d+/);
    expect(list.params).toEqual([25, 0]);
    expect(callsOf(/select count\(\*\)::int c from \(/)).toHaveLength(1);
  });

  it('GET /admin/users?role=employer unions only that table', async () => {
    on(/select count\(\*\)::int c from \(/, () => ({ rows: [{ c: 2 }] }));
    on(/select t\.role, t\.profile/, () => ({ rows: [] }));
    const res = await adminGet('/admin/users?role=employer');
    expect(res.body).toEqual({ data: [], total: 2, page: 1, pageSize: 25 });
    const list = callsOf(/select t\.role, t\.profile/)[0];
    expect(list.sql).toContain('from employers x');
    expect(list.sql).not.toContain('from job_seekers');
    expect(list.sql).not.toContain('from super_admins');
  });

  it('GET /admin/companies returns the envelope with SQL LIMIT/OFFSET', async () => {
    on(/select count\(\*\)::int c from employers/, () => ({ rows: [{ c: 12 }] }));
    on(/select \* from employers/, () => ({ rows: [{ id: EMPLOYER, company_name: 'Acme' }] }));
    const res = await adminGet('/admin/companies');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [{ id: EMPLOYER, company_name: 'Acme' }], total: 12, page: 1, pageSize: 25 });
    const list = callsOf(/select \* from employers/)[0];
    expect(list.sql).toMatch(/order by created_at desc limit \$\d+ offset \$\d+/);
    expect(list.params).toEqual([25, 0]);
  });

  it('GET /admin/jobs returns the envelope with the employer embed', async () => {
    on(/select count\(\*\)::int c from job_vacancies j left join employers/, () => ({ rows: [{ c: 4 }] }));
    on(/as employers/, () => ({ rows: [{ id: 'j1', title: 'Dev', employers: { id: EMPLOYER, company_name: 'Acme' } }] }));
    const res = await adminGet('/admin/jobs');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [{ id: 'j1', title: 'Dev', employers: { id: EMPLOYER, company_name: 'Acme' } }],
      total: 4, page: 1, pageSize: 25,
    });
    expect(callsOf(/as employers/)[0].sql).toMatch(/order by j\.created_at desc,\s*j\.id desc limit \$\d+ offset \$\d+/);
  });

  it('GET /admin/applications returns the envelope with seeker/job embeds', async () => {
    on(/select count\(\*\)::int c from job_applications a join/, () => ({ rows: [{ c: 9 }] }));
    on(/as seeker/, () => ({ rows: [{ id: 'a1', status: 'Applied', job: { title: 'Dev' }, seeker: { full_name: 'Ana' } }] }));
    const res = await adminGet('/admin/applications');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [{ id: 'a1', status: 'Applied', job: { title: 'Dev' }, seeker: { full_name: 'Ana' } }],
      total: 9, page: 1, pageSize: 25,
    });
    expect(callsOf(/as seeker/)[0].sql).toMatch(/order by a\.applied_at desc limit \$\d+ offset \$\d+/);
  });

  it('GET /admin/accreditations returns the envelope with embeds', async () => {
    on(/select count\(\*\)::int c from employer_accreditations a left join employers/, () => ({ rows: [{ c: 6 }] }));
    on(/to_jsonb\(e\) as employers/, () => ({ rows: [{ id: 'acc-1', status: 'pending', employers: { company_name: 'Acme' }, decided_by: { full_name: 'Boss' } }] }));
    const res = await adminGet('/admin/accreditations');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [{ id: 'acc-1', status: 'pending', employers: { company_name: 'Acme' }, decided_by: { full_name: 'Boss' } }],
      total: 6, page: 1, pageSize: 25,
    });
    // to_jsonb(e): a whole-row composite comes back from pg as raw record text,
    // so the embed must be built in SQL (see the route comment). Pending rows
    // are ordered first so the review queue survives server paging (BH-18).
    expect(callsOf(/to_jsonb\(e\) as employers/)[0].sql)
      .toMatch(/order by \(a\.status = 'pending'\) desc, a\.submitted_at desc limit \$\d+ offset \$\d+/);
  });

  it('page past the end → empty data, true total, OFFSET past the rows', async () => {
    on(/select count\(\*\)::int c from employers/, () => ({ rows: [{ c: 12 }] }));
    on(/select \* from employers/, () => ({ rows: [] }));
    const res = await adminGet('/admin/companies?page=99');
    expect(res.body).toEqual({ data: [], total: 12, page: 99, pageSize: 25 });
    expect(callsOf(/select \* from employers/)[0].params).toEqual([25, 2450]);
  });

  it.each([
    ['page=abc', 'page must be a positive integer'],
    ['page=0', 'page must be a positive integer'],
    ['page=1.5', 'page must be a positive integer'],
    ['pageSize=abc', 'pageSize must be a positive integer'],
    ['pageSize=0', 'pageSize must be a positive integer'],
    ['pageSize=-3', 'pageSize must be a positive integer'],
  ])('GET /admin/companies?%s → 400 with no DB round-trip', async (qs, message) => {
    const res = await adminGet(`/admin/companies?${qs}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message });
    expect(callsOf(/count\(\*\)::int c/)).toHaveLength(0);
  });

  it('clamps an absurd page/pageSize instead of overflowing the SQL OFFSET', async () => {
    on(/select count\(\*\)::int c from employers/, () => ({ rows: [{ c: 12 }] }));
    on(/select \* from employers/, () => ({ rows: [] }));
    const res = await adminGet('/admin/companies?page=99999999999999999999&pageSize=5000');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1_000_000, pageSize: 500 });
    expect(callsOf(/select \* from employers/)[0].params).toEqual([500, 499_999_500]);
  });

  it.each([
    ['/admin/users', EMPLOYER, 'employer'],
    ['/admin/companies', SEEKER, 'job-seeker'],
    ['/admin/jobs', EMPLOYER, 'employer'],
    ['/admin/applications', SEEKER, 'job-seeker'],
    ['/admin/accreditations', EMPLOYER, 'employer'],
  ])('GET %s → 403 for a non-admin', async (path, id, role) => {
    const res = await request(app).get(`/api${path}`).set('Cookie', as(id, role));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

// M1 — employer job listings carry the same envelope as the public list.
describe('M1 — GET /employers/:employerId/jobs is paginated', () => {
  it('returns the envelope with applicant_count and SQL LIMIT/OFFSET', async () => {
    on(/select count\(\*\)::int c from job_vacancies j left join employers/, () => ({ rows: [{ c: 9 }] }));
    on(/applicant_count/, () => ({ rows: [{ id: 'j1', company_id: EMPLOYER, company_name: 'Acme', logo_path: null, applicant_count: 4 }] }));
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`).set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(9);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(25);
    expect(res.body.data).toEqual([{
      id: 'j1', company_id: EMPLOYER, company_name: 'Acme', logo_path: null, applicant_count: 4,
      // the embed always carries the accreditation status (BH-29); this canned
      // row has none, so the key is explicitly null rather than absent.
      employers: { id: EMPLOYER, company_name: 'Acme', logo_path: null, accreditation_status: null },
    }]);
    const list = callsOf(/applicant_count/)[0];
    expect(list.sql).toMatch(/order by j\.created_at desc,\s*j\.id desc limit \$\d+ offset \$\d+/);
    expect(list.params).toEqual([EMPLOYER, 25, 0]);
  });

  it('page past the end → empty data with the true total', async () => {
    on(/select count\(\*\)::int c from job_vacancies j left join employers/, () => ({ rows: [{ c: 9 }] }));
    on(/count\(\*\) filter \(where status =/, () => ({ rows: [{ total: 9, published: 9, closed: 0, draft: 0 }] }));
    on(/applicant_count/, () => ({ rows: [] }));
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?page=5`).set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.body).toEqual({ data: [], total: 9, page: 5, pageSize: 25, counts: { total: 9, published: 9, closed: 0, draft: 0 } });
    expect(callsOf(/applicant_count/)[0].params).toEqual([EMPLOYER, 25, 100]);
  });

  it('sidebar counts cover the whole company and ignore ?status= (filter/paging do not move them)', async () => {
    on(/select count\(\*\)::int c from job_vacancies j left join employers/, () => ({ rows: [{ c: 2 }] }));
    on(/count\(\*\) filter \(where status =/, () => ({ rows: [{ total: 12, published: 7, closed: 3, draft: 2 }] }));
    on(/applicant_count/, () => ({ rows: [] }));
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?status=draft&page=3`)
      .set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], total: 2, page: 3, pageSize: 25, counts: { total: 12, published: 7, closed: 3, draft: 2 } });
    // The list count carries the status filter; the counts SQL must not.
    expect(callsOf(/select count\(\*\)::int c from job_vacancies j left join employers/)[0].params).toEqual([EMPLOYER, 'draft']);
    const counts = callsOf(/count\(\*\) filter \(where status =/)[0];
    expect(counts.sql).toContain('company_id = $1');
    expect(counts.sql).not.toContain('j.status');
    expect(counts.params).toEqual([EMPLOYER]);
  });

  it('junk page params → 400 with no query', async () => {
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?page=abc`).set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('page must be a positive integer');
    expect(callsOf(/job_vacancies/)).toHaveLength(0);
  });

  it('allows another employer to read published jobs (public, ADR-048)', async () => {
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs`).set('Cookie', as(OTHER_EMPLOYER, 'employer'));
    expect(res.status).toBe(200);
  });

  it('400 for a malformed company id, unchanged', async () => {
    const res = await request(app).get('/api/employers/nope/jobs').set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

// BH-17 — employment oversight saw only the newest 25 rows and computed stats
// from them. The list now carries the shared envelope (filters in SQL) and the
// stats come from one aggregate over every Accepted/Terminated application.
describe('BH-17 — employment oversight is server-paged', () => {
  it('GET /admin/employees returns the envelope and pushes page, filters, and search into SQL', async () => {
    on(/select count\(\*\)::int c from job_applications a join/, () => ({ rows: [{ c: 30 }] }));
    on(/as employment/, () => ({ rows: [{ id: 'emp-1', status: 'Accepted' }] }));
    const res = await adminGet('/admin/employees?page=2&pageSize=8&status=Accepted&employment_type=Full-time&search=50%25_off');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [{ id: 'emp-1', status: 'Accepted' }], total: 30, page: 2, pageSize: 8 });

    const count = callsOf(/select count\(\*\)::int c from job_applications a join/)[0];
    const list = callsOf(/as employment/)[0];
    for (const call of [count, list]) {
      // The Accepted/Terminated invariant is not a client filter.
      expect(call.sql).toContain("a.status in ('Accepted', 'Terminated')");
      expect(call.sql).toContain('a.status = $1');
      expect(call.sql).toContain('j.employment_type = $2');
      // One search param shared by the three documented columns, LIKE-escaped.
      expect(call.sql).toContain('(s.full_name ilike $3 or j.title ilike $3 or e.company_name ilike $3)');
      expect(call.params.slice(0, 3)).toEqual(['Accepted', 'Full-time', '%50\\%\\_off%']);
    }
    expect(list.sql).toMatch(/order by a\.updated_at desc limit \$4 offset \$5/);
    expect(list.params).toEqual(['Accepted', 'Full-time', '%50\\%\\_off%', 8, 8]);
  });

  it('GET /admin/employees defaults to page 1 / pageSize 25 and only the status invariant', async () => {
    on(/select count\(\*\)::int c from job_applications a join/, () => ({ rows: [{ c: 0 }] }));
    on(/as employment/, () => ({ rows: [] }));
    const res = await adminGet('/admin/employees');
    expect(res.body).toEqual({ data: [], total: 0, page: 1, pageSize: 25 });
    const list = callsOf(/as employment/)[0];
    expect(list.sql).toContain("a.status in ('Accepted', 'Terminated')");
    expect(list.sql).not.toContain('a.status = $');
    expect(list.params).toEqual([25, 0]);
  });

  it.each([
    ['status=Hired', 'status must be one of Accepted, Terminated'],
    ['employment_type=Freelance', 'employment_type must be one of '],
  ])('GET /admin/employees?%s → 400 with no query', async (qs, message) => {
    const res = await adminGet(`/admin/employees?${qs}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toContain(message);
    expect(callsOf(/job_applications/)).toHaveLength(0);
  });

  it('GET /admin/employees/stats aggregates every row in SQL, not one page', async () => {
    on(/select count\(\*\)::int total,/, () => ({ rows: [{ total: 30, active: 28, terminated: 2, employers: 4, barangays: 6 }] }));
    on(/select distinct j\.employment_type/, () => ({ rows: [{ employment_type: 'Contractual' }, { employment_type: 'Full-time' }] }));
    const res = await adminGet('/admin/employees/stats');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ total: 30, active: 28, terminated: 2, employers: 4, barangays: 6, types: ['Contractual', 'Full-time'] });

    const agg = callsOf(/select count\(\*\)::int total,/)[0];
    expect(agg.sql).toContain("count(*) filter (where a.status = 'Accepted')::int active");
    expect(agg.sql).toContain("count(*) filter (where a.status = 'Terminated')::int terminated");
    expect(agg.sql).toContain('count(distinct j.company_id)::int employers');
    expect(agg.sql).toContain('count(distinct s.barangay_district)::int barangays');
    expect(agg.sql).toContain("where a.status in ('Accepted', 'Terminated')");
    // The aggregate is global: no paging window can shrink it.
    expect(agg.sql).not.toMatch(/limit/i);
    expect(agg.params).toEqual([]);

    const types = callsOf(/select distinct j\.employment_type/)[0];
    expect(types.sql).toMatch(/j\.employment_type is not null/);
    expect(types.sql).toMatch(/order by j\.employment_type/);
  });

  it('GET /admin/employees/stats → 403 for a non-admin', async () => {
    const res = await request(app).get('/api/admin/employees/stats').set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

// BH-18/BH-40 — the applications and accreditation lists filter in SQL so the
// pages can page server-side instead of filtering one capped in-memory array.
describe('BH-18 — applications and accreditations filters run in SQL', () => {
  const APP_COUNT = /select count\(\*\)::int c from job_applications a join/;
  const APP_LIST = /as seeker/;
  const ACC_COUNT = /select count\(\*\)::int c from employer_accreditations a left join employers/;
  const ACC_LIST = /to_jsonb\(e\) as employers/;

  it('GET /admin/applications searches seeker, job title, and company with one escaped param', async () => {
    on(APP_COUNT, () => ({ rows: [{ c: 3 }] }));
    on(APP_LIST, () => ({ rows: [] }));
    const res = await adminGet('/admin/applications?search=50%25_off');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], total: 3, page: 1, pageSize: 25 });
    for (const call of [callsOf(APP_COUNT)[0], callsOf(APP_LIST)[0]]) {
      expect(call.sql).toContain('(s.full_name ilike $1 or j.title ilike $1 or e.company_name ilike $1)');
      expect(call.params[0]).toBe('%50\\%\\_off%');
    }
    expect(callsOf(APP_LIST)[0].sql).toMatch(/order by a\.applied_at desc limit \$2 offset \$3/);
  });

  it('GET /admin/applications filters an exact, case-insensitive barangay and composes with status/search', async () => {
    on(APP_COUNT, () => ({ rows: [{ c: 1 }] }));
    on(APP_LIST, () => ({ rows: [] }));
    const res = await adminGet('/admin/applications?status=Applied&search=ana&barangay=Santa%20Cruz&page=2&pageSize=10');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], total: 1, page: 2, pageSize: 10 });
    for (const call of [callsOf(APP_COUNT)[0], callsOf(APP_LIST)[0]]) {
      expect(call.sql).toContain('a.status = $1');
      expect(call.sql).toContain('(s.full_name ilike $2 or j.title ilike $2 or e.company_name ilike $2)');
      expect(call.sql).toContain('lower(btrim(s.barangay_district)) = lower($3)');
      expect(call.params.slice(0, 3)).toEqual(['Applied', '%ana%', 'Santa Cruz']);
    }
    expect(callsOf(APP_LIST)[0].params).toEqual(['Applied', '%ana%', 'Santa Cruz', 10, 10]);
  });

  it.each([
    ['search=a&search=b', 'search must be a string'],
    ['barangay=a&barangay=b', 'barangay must be a string'],
  ])('GET /admin/applications?%s → 400 with no query', async (qs, message) => {
    const res = await adminGet(`/admin/applications?${qs}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message });
    expect(callsOf(/job_applications/)).toHaveLength(0);
  });

  it('GET /admin/accreditations validates status, searches the company name, and orders pending first', async () => {
    on(ACC_COUNT, () => ({ rows: [{ c: 2 }] }));
    on(ACC_LIST, () => ({ rows: [{ id: 'acc-1', status: 'pending' }] }));
    const res = await adminGet('/admin/accreditations?status=pending&search=100%25');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [{ id: 'acc-1', status: 'pending' }], total: 2, page: 1, pageSize: 25 });
    for (const call of [callsOf(ACC_COUNT)[0], callsOf(ACC_LIST)[0]]) {
      expect(call.sql).toContain('a.status = $1');
      expect(call.sql).toContain('e.company_name ilike $2');
      expect(call.params.slice(0, 2)).toEqual(['pending', '%100\\%%']);
    }
    // Pending rows stay first across server pages, then newest submission.
    expect(callsOf(ACC_LIST)[0].sql).toMatch(/order by \(a\.status = 'pending'\) desc, a\.submitted_at desc limit \$3 offset \$4/);
    expect(callsOf(ACC_LIST)[0].params).toEqual(['pending', '%100\\%%', 25, 0]);
  });

  it.each([
    ['status=maybe', 'status must be one of none, pending, approved, rejected, resubmission, revoked'],
  ])('GET /admin/accreditations?%s → 400 with no query', async (qs, message) => {
    const res = await adminGet(`/admin/accreditations?${qs}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message });
    expect(callsOf(/employer_accreditations/)).toHaveLength(0);
  });

  it('GET /admin/accreditations keeps the envelope and pending-first order without filters', async () => {
    on(ACC_COUNT, () => ({ rows: [{ c: 0 }] }));
    on(ACC_LIST, () => ({ rows: [] }));
    const res = await adminGet('/admin/accreditations');
    expect(res.body).toEqual({ data: [], total: 0, page: 1, pageSize: 25 });
    const count = callsOf(ACC_COUNT)[0];
    expect(count.sql).not.toMatch(/where/);
    expect(count.params).toEqual([]);
    const list = callsOf(ACC_LIST)[0];
    expect(list.sql).toMatch(/order by \(a\.status = 'pending'\) desc, a\.submitted_at desc limit \$1 offset \$2/);
    expect(list.params).toEqual([25, 0]);
  });
});

// BH-47 — the Users page stat tiles come from one aggregate over the same
// deduplicated role union as the list, so a role-move stale row never counts
// twice and the tiles cannot drift from the table.
describe('BH-47 — GET /admin/users/stats', () => {
  const STATS = /count\(\*\) filter \(where role = 'job-seeker'\)/;

  it('returns the six counters from one DISTINCT ON union aggregate', async () => {
    on(STATS, () => ({ rows: [{ total: 9, seekers: 5, employers: 3, admins: 1, active: 8, suspended: 1 }] }));
    const res = await adminGet('/admin/users/stats');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ total: 9, seekers: 5, employers: 3, admins: 1, active: 8, suspended: 1 });

    const agg = callsOf(STATS)[0];
    // Same dedupe + precedence as GET /admin/users, so one id counts once.
    expect(agg.sql).toContain('distinct on (id)');
    expect(agg.sql).toContain('from job_seekers x');
    expect(agg.sql).toContain('from employers x');
    expect(agg.sql).toContain('from super_admins x');
    for (const literal of ["'job-seeker'", "'employer'", "'super-admin'", "'active'"]) {
      expect(agg.sql).toContain(literal);
    }
    expect(agg.sql).toMatch(/order by id, \(profile->>'status' <> 'inactive'\) desc, \(profile->>'status' = 'active'\) desc, ord/);
  });

  it('→ 403 for a non-admin', async () => {
    const res = await request(app).get('/api/admin/users/stats').set('Cookie', as(EMPLOYER, 'employer'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

// C2 — the CSV report builders scanned whole tables; they now bound the scan.
describe('C2 — report exports are bounded', () => {
  it('applies LIMIT/OFFSET to the row report (page 2)', async () => {
    on(/from job_vacancies j left join employers/, () => ({ rows: [] }));
    const res = await adminGet('/admin/reports/vacancies/export?page=2');
    expect(res.status).toBe(200);
    const call = callsOf(/from job_vacancies j left join employers/)[0];
    expect(call.sql).toMatch(/limit \$\d+ offset \$\d+/);
    expect(call.params).toEqual([500, 500]);
  });

  it('junk page → 400 with no query', async () => {
    const res = await adminGet('/admin/reports/vacancies/export?page=abc');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('page must be a positive integer');
    expect(callsOf(/from job_vacancies/)).toHaveLength(0);
  });

  it('403 for a non-admin, unchanged', async () => {
    const res = await request(app).get('/api/admin/reports/vacancies/export').set('Cookie', as(SEEKER, 'job-seeker'));
    expect(res.status).toBe(403);
  });
});
