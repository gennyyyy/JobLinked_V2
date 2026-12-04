import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Contract test for GET /admin/reports/summary (BH-19/BH-45): every PESO report
// figure is a SQL aggregate over the WHOLE selected range — never over a capped
// page of rows — and the monthly buckets follow from..to instead of "last six
// calendar months". 'Hired' is not an application_status; placements are 'Placed'.
const mocks = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  role: 'super-admin',
}));
vi.mock('../db.js', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('../auth.js', () => ({
  auth: (req, _res, next) => { req.user = { id: 'admin-1', email: 'a@x.com', role: mocks.role }; next(); },
  optionalAuth: (_req, _res, next) => next(),
  requireRole: (...roles) => (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient role' } }),
  supa: () => ({ auth: { admin: { inviteUserByEmail: vi.fn(), updateUserById: vi.fn() } } }),
}));
const { default: reportsRoutes } = await import('./reports.js');

const app = express();
app.use(express.json());
app.use('/api', reportsRoutes);
// eslint-disable-next-line no-unused-vars
app.use((e, _req, res, _next) => res.status(500).json({ error: { code: 'INTERNAL', message: 'boom' } }));

const FROM = '2026-01-01';
const TO = '2026-12-31';

const summary = (query = { from: FROM, to: TO }) =>
  request(app).get('/api/admin/reports/summary').query(query);

// Query order in the route: headline, months, barangaySeekers,
// barangayVacancies, barangayApplications, barangayPlacements, employmentTypes.
const RESULT_ROWS = [
  [{ vacancies: 3, openings: 7, applications: 9, placements: 2 }],
  [
    { month: '2026-01', applications: 6, placements: 1 },
    { month: '2026-02', applications: 3, placements: 1 },
  ],
  [{ key: 'poblacion', count: 10 }],
  [{ key: 'poblacion', count: 3 }],
  [{ key: 'poblacion', count: 9 }],
  [{ key: 'poblacion', count: 2 }],
  [{ name: 'Full-time', value: 3 }],
];

function stubQueries() {
  mocks.poolQuery.mockReset();
  for (const rows of RESULT_ROWS) mocks.poolQuery.mockResolvedValueOnce({ rows });
}

const sqlOf = (re) => mocks.poolQuery.mock.calls.map((call) => String(call[0])).find((sql) => re.test(sql));

beforeEach(() => {
  mocks.role = 'super-admin';
  stubQueries();
});

describe('GET /admin/reports/summary — range validation', () => {
  it.each([
    ['missing from', { to: TO }],
    ['missing to', { from: FROM }],
    ['non-date from', { from: 'not-a-date', to: TO }],
    ['unpadded date', { from: '2026-1-1', to: TO }],
    ['impossible calendar date', { from: '2026-02-31', to: TO }],
    ['backwards range', { from: '2026-12-31', to: '2026-01-01' }],
    ['range over ten years', { from: '2000-01-01', to: '2011-01-01' }],
  ])('%s answers 400 without querying', async (_label, query) => {
    mocks.poolQuery.mockReset();
    const r = await summary(query);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('BAD_REQUEST');
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });
});

describe('GET /admin/reports/summary — SQL aggregates the whole range', () => {
  it('counts vacancies/openings from published jobs created in range and applications/placements by applied_at', async () => {
    await summary();
    const sql = sqlOf(/from job_vacancies/);
    // Published vacancies created in [from, to], including the whole `to` day.
    expect(sql).toMatch(/status = 'published'/);
    expect(sql).toMatch(/created_at >= \$1::date/);
    expect(sql).toMatch(/created_at < \(\$2::date \+ interval '1 day'\)/);
    expect(sql).toMatch(/sum\(vacancies\)/);
    // Applications by submission date; placements are the 'Placed' subset.
    expect(sql).toMatch(/from job_applications/);
    expect(sql).toMatch(/applied_at >= \$1::date/);
    expect(sql).toMatch(/applied_at < \(\$2::date \+ interval '1 day'\)/);
    expect(sql).toMatch(/status = 'Placed'/);
    expect(sql).not.toMatch(/Hired/);
  });

  it('emits one generate_series month bucket per month from..to, clipped to the range', async () => {
    await summary();
    const sql = sqlOf(/generate_series/);
    expect(sql).toMatch(/generate_series\(date_trunc\('month', \$1::date\), date_trunc\('month', \$2::date\), interval '1 month'\)/);
    expect(sql).toMatch(/to_char\(m\.month, 'YYYY-MM'\)/);
    // Edge months must not include days outside the selected range.
    expect(sql).toMatch(/a\.applied_at >= greatest\(m\.month, \$1::date\)/);
    expect(sql).toMatch(/a\.applied_at < least\(m\.month \+ interval '1 month', \$2::date \+ interval '1 day'\)/);
    expect(sql).toMatch(/filter \(where a\.status = 'Placed'\)/);
  });

  it('groups every barangay aggregate on lower(btrim(...)) and published employment types', async () => {
    await summary();
    const sqls = mocks.poolQuery.mock.calls.map((call) => String(call[0]));
    const seekers = sqls.find((sql) => /from job_seekers/.test(sql));
    const vacancies = sqls.find((sql) => /from job_vacancies\s+where status = 'published'/.test(sql) && /lower\(btrim\(location\)\)/.test(sql));
    const applications = sqls.find((sql) => /lower\(btrim\(s\.barangay_district\)\)/.test(sql));
    const placements = sqls.find((sql) => /lower\(btrim\(s\.barangay_district\)\)/.test(sql) && /a\.status = 'Placed'/.test(sql));
    const types = sqls.find((sql) => /group by employment_type/.test(sql));

    expect(seekers).toMatch(/lower\(btrim\(barangay_district\)\) as key/);
    expect(seekers).toMatch(/barangay_district is not null and btrim\(barangay_district\) <> ''/);
    expect(vacancies).toMatch(/lower\(btrim\(location\)\) as key/);
    expect(vacancies).toMatch(/created_at >= \$1::date/);
    expect(applications).toMatch(/a\.applied_at >= \$1::date/);
    expect(placements).toMatch(/a\.status = 'Placed'/);
    expect(types).toMatch(/from job_vacancies/);
    expect(types).toMatch(/status = 'published'/);
    expect(types).toMatch(/employment_type is not null/);
    // BH-19: none of the summary reads may page the tables.
    expect(sqls.some((sql) => /\blimit\b/i.test(sql))).toBe(false);
  });

  it('binds the range dates to the range-scoped queries only', async () => {
    await summary();
    for (const call of mocks.poolQuery.mock.calls) {
      const sql = String(call[0]);
      if (sql.includes('$1::date')) expect(call[1]).toEqual([FROM, TO]);
      else expect(call[1] ?? []).toEqual([]);
    }
  });

  it('maps the SQL rows to the numeric response contract', async () => {
    const r = await summary();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      vacancies: 3,
      openings: 7,
      applications: 9,
      placements: 2,
      months: [
        { month: '2026-01', applications: 6, placements: 1 },
        { month: '2026-02', applications: 3, placements: 1 },
      ],
      barangaySeekers: [{ key: 'poblacion', count: 10 }],
      barangayVacancies: [{ key: 'poblacion', count: 3 }],
      barangayApplications: [{ key: 'poblacion', count: 9 }],
      barangayPlacements: [{ key: 'poblacion', count: 2 }],
      employmentTypes: [{ name: 'Full-time', value: 3 }],
    });
    expect(Object.keys(r.body)).toEqual([
      'vacancies', 'openings', 'applications', 'placements', 'months', 'barangaySeekers',
      'barangayVacancies', 'barangayApplications', 'barangayPlacements', 'employmentTypes',
    ]);
  });

  it('defaults absent aggregate rows to zero numbers', async () => {
    mocks.poolQuery.mockReset();
    for (let i = 0; i < RESULT_ROWS.length; i += 1) mocks.poolQuery.mockResolvedValueOnce({ rows: [] });
    const r = await summary();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ vacancies: 0, openings: 0, applications: 0, placements: 0 });
    expect(r.body.months).toEqual([]);
    expect(r.body.barangaySeekers).toEqual([]);
  });
});

describe('GET /admin/reports/summary — access', () => {
  it('403 FORBIDDEN for a non-admin with no query run', async () => {
    mocks.role = 'employer';
    const r = await summary();
    expect(r.status).toBe(403);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });
});
