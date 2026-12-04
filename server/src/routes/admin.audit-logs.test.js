import express from 'express';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// The audit-log read is additive: target_name names the audited user, and the
// actor lookup must not multiply rows when a moved user has an inactive row in
// an old role table. Both are asserted on the SQL the route actually sends.
// BH-18: the read now answers the standard { data, total, page, pageSize }
// envelope (default 500, max 2000) and searches over action/entity/entity_id
// plus the actor name/email coalesces.

const mocks = vi.hoisted(() => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })) }));

vi.mock('../db.js', () => ({ pool: { query: mocks.query } }));
vi.mock('../auth.js', () => ({
  auth: (req, _res, next) => {
    req.user = { id: 'admin-1', email: 'a@x.com', role: 'super-admin' };
    next();
  },
  requireRole: (...roles) => (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient role' } }),
  // admin.js imports EMPLOYMENT_TYPES from jobs.js (BH-17), whose module scope
  // now needs this export to load under the mock.
  optionalAuth: (_req, _res, next) => next(),
  supa: () => ({ auth: {} }),
}));
vi.mock('../ba.js', () => ({ auth: { api: {} } }));

process.env.RETENTION_DISABLE = '1';
const { default: adminRoutes } = await import('./admin.js');

let base, server;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', adminRoutes);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterAll(() => new Promise((r) => server.close(r)));

const getLogs = (qs = '') => fetch(`${base}/admin/audit-logs${qs}`);
const calls = () => mocks.query.mock.calls.map(([sql, params = []]) => ({ sql: String(sql), params }));
const listCall = () => calls().find((c) => /as target_name/.test(c.sql));
const countCall = () => calls().find((c) => /select count\(\*\)::int c from audit_logs/.test(c.sql));
const stub = ({ total = 0, rows = [] } = {}) => mocks.query.mockImplementation(async (sql) => (
  /select count\(\*\)::int c from audit_logs/.test(String(sql)) ? { rows: [{ c: total }] } : { rows }));

beforeEach(() => {
  mocks.query.mockReset();
  stub();
});

describe('GET /admin/audit-logs', () => {
  it('returns the standard envelope and passes target_name through', async () => {
    stub({ total: 1, rows: [{ id: '1', action: 'user.role.change', actor_name: 'Admin One', target_name: 'Grace Hopper' }] });
    const res = await getLogs();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: [{ id: '1', action: 'user.role.change', actor_name: 'Admin One', target_name: 'Grace Hopper' }],
      total: 1, page: 1, pageSize: 500,
    });
  });

  it('resolves target_name from entity + entity_id in a CASE, without actor joins', async () => {
    const res = await getLogs();
    expect(res.status).toBe(200);
    const sql = listCall().sql;
    expect(sql).toContain('as target_name');
    expect(sql).toContain("when 'super_admins' then (select s.full_name from super_admins s where s.id::text = l.entity_id)");
    expect(sql).toContain("when 'employers' then (select e.full_name from employers e where e.id::text = l.entity_id)");
    expect(sql).toContain("when 'job_seekers' then (select j.full_name from job_seekers j where j.id::text = l.entity_id)");
    // A moved actor keeps an inactive row in an old table; a LEFT JOIN could
    // therefore duplicate rows. The actor lookup must stay a scalar subquery.
    expect(sql).not.toMatch(/left join/i);
  });

  it('prefers super_admins → employers → job_seekers for the actor', async () => {
    await getLogs();
    const sql = listCall().sql;
    const superAdmin = sql.indexOf('from super_admins s where s.id = l.user_id');
    const employer = sql.indexOf('from employers e where e.id = l.user_id');
    const seeker = sql.indexOf('from job_seekers j where j.id = l.user_id');
    expect(superAdmin).toBeGreaterThan(-1);
    expect(employer).toBeGreaterThan(superAdmin);
    expect(seeker).toBeGreaterThan(employer);
  });

  it('searches action/entity/entity_id and both actor coalesces with one escaped param', async () => {
    await getLogs('?search=50%25_off');
    const count = countCall();
    const list = listCall();
    for (const call of [count, list]) {
      expect(call.sql).toContain('l.action ilike $1');
      expect(call.sql).toContain('l.entity ilike $1');
      expect(call.sql).toContain('l.entity_id ilike $1');
      // One reused param for the five documented columns: both coalesces too.
      expect(call.sql.match(/ilike \$1/g)).toHaveLength(5);
      expect(call.params[0]).toBe('%50\\%\\_off%');
    }
    expect(count.params).toEqual(['%50\\%\\_off%']);
  });

  it('composes filters and total with the same WHERE', async () => {
    const USER = '11111111-1111-4111-8111-111111111111';
    const res = await getLogs(`?userId=${USER}&action=role&from=2026-01-01&to=2026-01-31&search=ana&page=2&pageSize=10`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: [], total: 0, page: 2, pageSize: 10 });

    const count = countCall();
    const list = listCall();
    const filterParams = [USER, '%role%', '2026-01-01T00:00:00', '2026-01-31T23:59:59.999', '%ana%'];
    for (const call of [count, list]) {
      expect(call.sql).toContain('l.user_id = $1');
      expect(call.sql).toContain('l.action ilike $2');
      expect(call.sql).toContain('l.created_at >= $3');
      expect(call.sql).toContain('l.created_at <= $4');
      expect(call.sql).toContain('(l.action ilike $5 or l.entity ilike $5 or l.entity_id ilike $5');
      expect(call.params.slice(0, 5)).toEqual(filterParams);
    }
    expect(count.params).toEqual(filterParams);
    expect(list.sql).toMatch(/order by l\.created_at desc limit \$6 offset \$7/);
    expect(list.params).toEqual([...filterParams, 10, 10]);
  });

  it.each([
    ['page=abc', 'page must be a positive integer'],
    ['page=0', 'page must be a positive integer'],
    ['pageSize=abc', 'pageSize must be a positive integer'],
    ['pageSize=0', 'pageSize must be a positive integer'],
  ])('?%s → 400 with no query', async (qs, message) => {
    const res = await getLogs(`?${qs}`);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual({ code: 'BAD_REQUEST', message });
    expect(calls()).toHaveLength(0);
  });

  // NP-01: the regex passed an impossible day; Date.parse then rolled it over
  // and the concatenated bound reached Postgres as 22008 → 500.
  it.each(['2026-02-31', '2026-02-29'])('?from=%s → 400 with no query', async (from) => {
    const res = await getLogs(`?from=${from}`);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual({ code: 'BAD_REQUEST', message: 'from must be a YYYY-MM-DD date' });
    expect(calls()).toHaveLength(0);
  });

  it('defaults to page 1 / pageSize 500 and ignores the retired limit param', async () => {
    const res = await getLogs('?limit=3');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: [], total: 0, page: 1, pageSize: 500 });
    expect(listCall().sql).toMatch(/limit \$1 offset \$2/);
    expect(listCall().params).toEqual([500, 0]);
  });
});
