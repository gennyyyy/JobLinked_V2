// Task 3: GET /admin/jobs?company_id=<uuid> narrows the existing list to one
// employer. Optional and UUID-validated (400 on malformed); the status
// allow-list and the { data, total, page, pageSize } envelope are unchanged.
import express from 'express';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ poolQuery: vi.fn(), role: 'super-admin' }));
vi.mock('../db.js', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('../auth.js', () => ({
  auth: (req, _res, next) => {
    req.user = { id: 'admin-1', email: 'a@x.com', role: mocks.role };
    next();
  },
  requireRole: (...roles) => (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient role' } }),
  optionalAuth: (_req, _res, next) => next(),
  supa: () => ({ auth: {} }),
}));
const { default: adminRoutes } = await import('./admin-jobs.js');
const { JOB_CARD_COLS } = await import('./jobs.js');

const COMPANY = '11111111-1111-4111-8111-111111111111';

let base, server;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', adminRoutes);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  mocks.role = 'super-admin';
  mocks.poolQuery.mockReset().mockImplementation(async (sql) => (
    /count\(\*\)::int/.test(String(sql)) ? { rows: [{ c: 0 }] } : { rows: [] }));
});

const get = (qs) => fetch(`${base}/admin/jobs${qs}`);
// The count query carries the whole from/where, so it is the cheapest place
// to read the generated SQL and params.
const countCall = () => mocks.poolQuery.mock.calls
  .map((c) => ({ sql: String(c[0]), params: c[1] || [] }))
  .find((c) => /count\(\*\)::int/.test(c.sql));
const pageCall = () => mocks.poolQuery.mock.calls
  .map((c) => ({ sql: String(c[0]), params: c[1] || [] }))
  .find((c) => /as employers/.test(c.sql));

describe('GET /admin/jobs company filter', () => {
  it('adds company_id to the where clause and keeps the list envelope', async () => {
    const r = await get(`?company_id=${COMPANY}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ data: [], total: 0, page: 1, pageSize: 25 });

    const { sql, params } = countCall();
    expect(sql).toContain('where j.company_id = $1');
    expect(params).toEqual([COMPANY]);
  });

  it('combines company_id with the existing status filter', async () => {
    const r = await get(`?company_id=${COMPANY}&status=published`);
    expect(r.status).toBe(200);
    const { sql, params } = countCall();
    expect(sql).toContain('where j.status = $1 and j.company_id = $2');
    expect(params).toEqual(['published', COMPANY]);
  });

  it('leaves the query unchanged without company_id', async () => {
    await get('');
    const { sql, params } = countCall();
    expect(sql).not.toContain('j.company_id = ');
    expect(sql).not.toContain('where');
    expect(params).toEqual([]);
  });

  it('keeps the status-only query unchanged', async () => {
    await get('?status=published');
    const { sql, params } = countCall();
    expect(sql).toContain('where j.status = $1');
    expect(sql).not.toContain('j.company_id = ');
    expect(params).toEqual(['published']);
  });

  it('400s a malformed company_id without querying', async () => {
    const r = await get('?company_id=not-a-uuid');
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe('BAD_REQUEST');
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('403s a caller that is not a super-admin', async () => {
    mocks.role = 'employer';
    const r = await get(`?company_id=${COMPANY}`);
    expect(r.status).toBe(403);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });
});

// BH-40/BH-41: one escaped search param over the job title and the employer's
// company name, composed with the status/company filters; count and page share
// the whole WHERE.
describe('GET /admin/jobs search', () => {
  it('adds search over title and company with one escaped param, composed after status/company_id', async () => {
    const r = await get(`?status=published&company_id=${COMPANY}&search=50%25_off`);
    expect(r.status).toBe(200);

    for (const call of [countCall(), pageCall()]) {
      expect(call.sql).toContain('j.status = $1');
      expect(call.sql).toContain('j.company_id = $2');
      expect(call.sql).toContain('(j.title ilike $3 or e.company_name ilike $3)');
      expect(call.params.slice(0, 3)).toEqual(['published', COMPANY, '%50\\%\\_off%']);
    }
    expect(pageCall().params).toEqual(['published', COMPANY, '%50\\%\\_off%', 25, 0]);
  });

  it('leaves the query unchanged without search', async () => {
    await get(`?status=published`);
    const { sql, params } = countCall();
    expect(sql).not.toContain('ilike');
    expect(params).toEqual(['published']);
  });

  it('400s a repeated search value without querying', async () => {
    const r = await get('?search=a&search=b');
    expect(r.status).toBe(400);
    expect((await r.json()).error).toEqual({ code: 'BAD_REQUEST', message: 'search must be a string' });
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });
});

// ADR-065: the ledger is card-slim; full text comes from GET /jobs/:id when the
// review dialog opens. The employer embed is the ledger's accreditation source
// and must survive byte-identical. The mocked pool cannot execute SQL, so the
// contract is pinned structurally: select list, excluded text columns, embed.
// 'j.id' → 'id'; the experience_label expression → its alias.
const CARD_KEYS = JOB_CARD_COLS.split(', ').map((c) => c.split(' as ').pop().replace('j.', ''));
const cardRow = () => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Encoder', field: 'IT', office: 'Main',
  skills: [], tags: [], location: 'Guyong, Santa Maria, Bulacan', employment_type: 'Full-time',
  work_arrangement: 'On-site', salary_min: 10000, salary_max: 18000, vacancies: 1, deadline: null,
  created_at: '2026-01-01T00:00:00.000Z', status: 'pending', company_id: COMPANY,
  experience_label: '2 years',
  employers: { id: COMPANY, company_name: 'Acme', accreditation_status: 'approved' },
});

describe('GET /admin/jobs card rows (ADR-065)', () => {
  it('admin jobs list rows are card-slim and keep the accreditation embed', async () => {
    mocks.poolQuery.mockImplementation(async (sql) => (
      /count\(\*\)::int/.test(String(sql)) ? { rows: [{ c: 1 }] } : { rows: [cardRow()] }));

    const r = await get('');
    expect(r.status).toBe(200);
    const row = (await r.json()).data[0];

    for (const key of CARD_KEYS) expect(row).toHaveProperty(key);
    expect(row.experience_label).toBe('2 years');
    for (const key of ['description', 'requirements', 'benefits', 'instructions', 'remarks', 'updated_at']) {
      expect(row).not.toHaveProperty(key);
    }
    expect(row.employers).toEqual({ id: COMPANY, company_name: 'Acme', accreditation_status: 'approved' });

    const { sql } = pageCall();
    expect(sql).toContain(`select ${JOB_CARD_COLS}, json_build_object('id', e.id, 'company_name', e.company_name, 'accreditation_status', e.accreditation_status) as employers`);
    expect(sql).not.toContain('j.*');
  });
});
