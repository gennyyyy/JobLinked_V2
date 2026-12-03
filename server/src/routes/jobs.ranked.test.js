import express from 'express';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// Runtime: ranked=1 ranks the filtered pool in JS (rankPool) and slices pages
// from the ranked order, so `total` still comes from the count query and the
// payload never carries the requirements blob.
const mocks = vi.hoisted(() => ({ poolQuery: vi.fn(), user: null }));
vi.mock('../db.js', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('../auth.js', () => ({
  auth: (req, _res, next) => next(),
  optionalAuth: (req, _res, next) => { req.user = mocks.user; next(); },
  requireRole: () => (req, _res, next) => next(),
}));
const { default: jobRoutes } = await import('./jobs.js');

let base, server;
beforeAll(async () => {
  const app = express();
  app.use('/api', jobRoutes);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterAll(() => new Promise((r) => server.close(r)));

const seeker = { id: 's1', role: 'job-seeker' };
const profile = (over = {}) => ({ skills: [], field: '', barangay_district: '', preferred_position: '', ...over });
const job = (over = {}) => ({
  id: 'j1', title: 'Job', company_id: null, created_at: '2026-01-01T00:00:00.000Z',
  skills: [], field: '', location: '', description: '', requirements: '', ...over,
});

// Route the mocked pool the way the handler queries it: profile/education
// selects by table name, the count before the page query.
const setup = ({ total = 0, seekerRow = profile(), education = [], pool = [] } = {}) => {
  mocks.poolQuery.mockImplementation(async (sql) => {
    if (sql.includes('from education')) return { rows: education };
    if (sql.includes('from job_seekers')) return { rows: seekerRow ? [seekerRow] : [] };
    if (sql.startsWith('select count(*)::int c')) return { rows: [{ c: total }] };
    return { rows: pool };
  });
};

beforeEach(() => {
  mocks.poolQuery.mockReset();
  mocks.user = null;
  setup();
});

const get = (qs) => fetch(`${base}/jobs${qs}`);

describe('GET /jobs ranked=1', () => {
  it('400s for anonymous and non-seeker callers before any profile query', async () => {
    mocks.user = null;
    let r = await get('?ranked=1');
    expect(r.status).toBe(400);
    mocks.user = { id: 'e1', role: 'employer' };
    r = await get('?ranked=1');
    expect(r.status).toBe(400);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('400s on a ranked value other than 1', async () => {
    mocks.user = seeker;
    const r = await get('?ranked=true');
    expect(r.status).toBe(400);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('ranks by profile: skills match first, total and envelope unchanged, text blobs stripped', async () => {
    mocks.user = seeker;
    setup({
      total: 2,
      seekerRow: profile({ skills: ['welding'] }),
      pool: [
        job({ id: 'newer', skills: [] }),
        job({ id: 'match', skills: ['Welding'] }),
      ],
    });
    const r = await get('?ranked=1&fields=card');
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body).toMatchObject({ total: 2, page: 1, pageSize: 10 });
    expect(body.jobs.map((j) => j.id)).toEqual(['match', 'newer']);
    for (const j of body.jobs) {
      expect(j).not.toHaveProperty('requirements');
      expect(j).not.toHaveProperty('description');
    }
    // Pool select: card cols + description/requirements for the scorer, capped,
    // no OFFSET.
    const poolSql = mocks.poolQuery.mock.calls.map((c) => c[0]).find((s) => s.includes('j.requirements'));
    expect(poolSql).toContain('j.description');
    expect(poolSql).toContain('from job_vacancies');
    expect(poolSql).toContain('limit');
    expect(poolSql).not.toContain('offset');
  });

  it('ranks a job whose matching skill appears only in its requirements text first', async () => {
    mocks.user = seeker;
    setup({
      total: 2,
      seekerRow: profile({ skills: ['javascript'] }),
      pool: [
        job({ id: 'sales', title: 'Sales Associate', skills: ['Sales', 'Communication'], requirements: 'Customer service experience' }),
        job({ id: 'dev', title: 'Web Developer', skills: ['Teamwork'], requirements: 'HTML, CSS, and JavaScript; React a plus' }),
      ],
    });
    const r = await get('?ranked=1&fields=card');
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.jobs.map((j) => j.id)).toEqual(['dev', 'sales']);
  });

  it('slices the ranked order across pages (page 2 = next-ranked rows, no repeats)', async () => {
    mocks.user = seeker;
    setup({
      total: 3,
      seekerRow: profile({ skills: ['welding'] }),
      pool: [
        job({ id: 'a', skills: ['welding'] }),
        job({ id: 'b' }),
        job({ id: 'c' }),
      ],
    });
    const r = await get('?ranked=1&page=2&pageSize=2');
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.jobs.map((j) => j.id)).toEqual(['c']);
  });

  it('seeker without ranked=1 keeps the unranked path (no profile queries, OFFSET present)', async () => {
    mocks.user = seeker;
    await get('');
    const sqls = mocks.poolQuery.mock.calls.map((c) => c[0]);
    expect(sqls.some((s) => s.includes('job_seekers'))).toBe(false);
    expect(sqls.some((s) => s.includes('offset'))).toBe(true);
  });
});
