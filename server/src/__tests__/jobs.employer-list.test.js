import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';
import { JOB_CARD_COLS } from '../routes/jobs.js';

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const ADMIN = '44444444-4444-4444-4444-444444444444';
const COUNT_ROW = { total: 7, published: 5, closed: 1, draft: 1 };
const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

// ADR-065 card mode on the employer listing: the page select swaps j.* for the
// card columns but keeps applicant_count and the logo embed; the page total and
// the company-wide sidebar counts are untouched. The mocked pool cannot execute
// SQL, so the contract is pinned structurally: the select list, the excluded
// text columns, and the two count queries.
// 'j.id' → 'id'; the experience_label expression → its alias.
const CARD_KEYS = JOB_CARD_COLS.split(', ').map((c) => c.split(' as ').pop().replace('j.', ''));
const job = (extra = {}) => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Encoder', field: 'IT', office: 'Main',
  skills: [], tags: [], location: 'Guyong, Santa Maria, Bulacan', employment_type: 'Full-time',
  work_arrangement: 'On-site', salary_min: 10000, salary_max: 18000, vacancies: 1, deadline: null,
  created_at: '2026-01-01T00:00:00.000Z', status: 'published', company_id: EMPLOYER,
  company_name: 'Acme', logo_path: null, logo_updated_at: null, applicant_count: 2,
  experience_label: null, ...extra,
});
const fullJob = () => job({ description: 'Build things', requirements: 'Experience: 2 years', benefits: 'HMO', instructions: 'Email us' });

// The three statements in call order-agnostic form: page total, sidebar counts,
// then the page itself (matched by its select list).
const stubList = (rows) => {
  on(/select count\(\*\)::int c from job_vacancies/, () => ({ rows: [{ c: 1 }] }));
  on(/select count\(\*\)::int total,\s+count\(\*\) filter/, () => ({ rows: [COUNT_ROW] }));
  on((sql) => /^select j\./.test(sql), () => ({ rows: [].concat(rows) }));
};

describe('GET /api/employers/:id/jobs card mode (ADR-065)', () => {
  it('employer card rows exclude full text, keep applicant_count, counts and PESO remarks for owner/admin', async () => {
    const REMARKS = 'Add the salary range and your company address.';
    stubList(job({ remarks: REMARKS }));
    // remarks are moderation feedback: only the employer and a super-admin see them.
    const callers = [loginAs({ id: EMPLOYER, role: 'employer' }), loginAs({ id: ADMIN, role: 'super-admin' })];

    for (const [i, cookie] of callers.entries()) {
      const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?fields=card`).set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.counts).toEqual(COUNT_ROW);

      const page = callsOf(/^select j\./)[i];
      expect(page.sql).toContain(`select ${JOB_CARD_COLS}, j.remarks, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at,`);
      expect(page.sql).toContain('(select count(*)::int from job_applications a where a.job_id = j.id) as applicant_count');
      expect(page.sql).not.toMatch(/j\.\*/);
      // requirements is only read by experience_label — never selected as a column.
      expect(page.sql).not.toMatch(/j\.(description|benefits|instructions)\b/);
      expect(page.sql).not.toContain(', j.requirements');
      // remarks is employer-only moderation feedback: the card branch opts in for
      // the owner/admin, the shared constant must not (public / by-ids lists never
      // render it).
      expect(page.sql).toContain(', j.remarks');
      expect(JOB_CARD_COLS).not.toContain('remarks');

      const row = res.body.data[0];
      expect(CARD_KEYS.every((key) => Object.hasOwn(row, key))).toBe(true);
      expect(row.applicant_count).toBe(2);
      expect(row.remarks).toBe(REMARKS);
      expect(row.employers).toMatchObject({ id: EMPLOYER, company_name: 'Acme' });
      for (const excluded of ['description', 'requirements', 'benefits', 'instructions']) {
        expect(row).not.toHaveProperty(excluded);
      }
    }

    // Neither count query takes the card swap or the applicant subquery.
    expect(callsOf(/select count\(\*\)::int c from job_vacancies/)[0].sql).not.toContain('applicant_count');
    const counts = callsOf(/select count\(\*\)::int total,/)[0];
    expect(counts.sql).toContain('from job_vacancies where company_id = $1');
    expect(counts.sql).not.toMatch(/j\./);
  });

  it('anonymous card rows never select or return PESO remarks (public employer profile)', async () => {
    stubList(job());

    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?fields=card`);

    expect(res.status).toBe(200);
    // The page select is exactly the shared card columns: no j.remarks appended.
    expect(callsOf(/^select j\./)[0].sql).toContain(`select ${JOB_CARD_COLS}, e.company_name`);
    expect(callsOf(/^select j\./)[0].sql).not.toContain(', j.remarks');
    // Postgres returns exactly the selected columns, so the row keeps no remarks
    // key at all — not even remarks: null.
    expect(Object.hasOwn(res.body.data[0], 'remarks')).toBe(false);
  });

  it('card rows carry experience_label, null when the posting has no Experience: line', async () => {
    stubList([job({ experience_label: '2 years' }), job({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', experience_label: null })]);

    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?fields=card`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((row) => row.experience_label)).toEqual(['2 years', null]);
    expect(callsOf(/^select j\./)[0].sql)
      .toContain("substring(j.requirements from '(?n)^[[:space:]]*Experience:[[:space:]]*(.*)') as experience_label");
  });

  it('keeps full rows when fields is absent or empty (the edit form relies on them)', async () => {
    stubList(fullJob());

    for (const path of [`/api/employers/${EMPLOYER}/jobs`, `/api/employers/${EMPLOYER}/jobs?fields=`]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.body.data[0].description).toBe('Build things');
      expect(res.body.data[0].applicant_count).toBe(2);
      expect(res.body.counts).toEqual(COUNT_ROW);
    }
    const pages = callsOf(/^select j\.\*/);
    expect(pages).toHaveLength(2);
    expect(pages[0].sql).toContain('select j.*, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at,');
  });

  it('rejects any other non-empty fields value with no DB round-trip', async () => {
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?fields=full`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/select/)).toHaveLength(0);
  });
});

// BH-40/BH-41 — the employer JobPosts page searches server-side over the full
// row (description/requirements included), while the public branch stays
// untouched and ignores the param entirely.
describe('GET /api/employers/:id/jobs owner search (BH-41)', () => {
  const owner = () => loginAs({ id: EMPLOYER, role: 'employer' });
  const SEARCH_SQL = '(j.title ilike $2 or j.description ilike $2 or j.requirements ilike $2 or j.office ilike $2 or j.location ilike $2)';

  it('matches a description-only keyword through the count and the page query', async () => {
    stubList(job({ description: 'Operate the CNC machine' }));
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?search=cnc`).set('Cookie', owner());
    expect(res.status).toBe(200);
    expect(res.body.data[0].description).toContain('CNC');

    const count = callsOf(/select count\(\*\)::int c from job_vacancies/)[0];
    const page = callsOf(/^select j\./)[0];
    for (const call of [count, page]) {
      expect(call.sql).toContain(SEARCH_SQL);
      expect(call.params.slice(0, 2)).toEqual([EMPLOYER, '%cnc%']);
    }
    expect(page.params).toEqual([EMPLOYER, '%cnc%', 25, 0]);
  });

  it('escapes LIKE metacharacters in the search param', async () => {
    stubList([]);
    await request(app).get(`/api/employers/${EMPLOYER}/jobs?search=50%25_off`).set('Cookie', owner());
    expect(callsOf(/^select j\./)[0].params[1]).toBe('%50\\%\\_off%');
  });

  it('requires a single string search value for the owner', async () => {
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?search=a&search=b`).set('Cookie', owner());
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message: 'search must be a string' });
    expect(callsOf(/job_vacancies/)).toHaveLength(0);
  });

  it('public branch ignores search: no search clause, no 400 on junk, visibility unchanged', async () => {
    stubList([job()]);
    const res = await request(app).get(`/api/employers/${EMPLOYER}/jobs?search=a&search=b`);
    expect(res.status).toBe(200);
    const count = callsOf(/select count\(\*\)::int c from job_vacancies/)[0];
    expect(count.sql).not.toMatch(/ilike/i);
    expect(count.params).toEqual([EMPLOYER, 'published']);
    expect(callsOf(/^select j\./)[0].sql).not.toMatch(/ilike/i);
  });
});
