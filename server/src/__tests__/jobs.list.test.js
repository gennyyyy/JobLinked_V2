import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';
import { EXPERIENCE_BUCKETS, JOB_CARD_COLS } from '../routes/jobs.js';

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const job = (id = 'j1') => ({ id, title: 'Dev', status: 'published', company_id: EMPLOYER, company_name: 'Acme', logo_path: null, tags: [] });

describe('GET /api/jobs list pagination', () => {
  it('default sort: SQL contains the id tiebreaker and response returns jobs + total', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 2 }] }));
    on((sql) => /select j\.\*, e\.company_name/.test(sql), () => ({ rows: [job('j1'), job('j2')] }));
    const res = await request(app).get('/api/jobs');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.jobs).toHaveLength(2);
    const list = callsOf(/select j\.\*, e\.company_name/)[0];
    expect(list.sql).toMatch(/order by j\.created_at desc,\s*j\.id desc/i);
    expect(list.sql).toMatch(/order by j\.created_at (asc|desc),\s*j\.id (asc|desc)/i);
  });

  it('asc sort: tiebreaker follows the requested direction', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 1 }] }));
    on((sql) => /select j\.\*, e\.company_name/.test(sql), () => ({ rows: [job('j1')] }));
    const res = await request(app).get('/api/jobs?order=created_at.asc');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.jobs).toHaveLength(1);
    const list = callsOf(/select j\.\*, e\.company_name/)[0];
    expect(list.sql).toMatch(/order by j\.created_at asc,\s*j\.id asc/i);
  });

  it('junk page param → 400 BAD_REQUEST with no DB round-trip', async () => {
    const res = await request(app).get('/api/jobs?page=abc');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

// ADR-065 card mode: ?fields=card swaps the page select for the explicit card
// columns. The mocked pool cannot execute SQL, so the column set is pinned two
// ways: the exported contract string and the generated select list. Card rows
// also carry experience_label (the SQL-computed Experience: line) so JobCard
// keeps its badge without the requirements blob.
const CARD_COLS = 'j.id, j.title, j.field, j.office, j.skills, j.tags, j.location, j.employment_type, j.work_arrangement, j.salary_min, j.salary_max, j.vacancies, j.deadline, j.created_at, j.status, j.company_id';
const EXPERIENCE_LABEL_COL = "substring(j.requirements from '(?n)^[[:space:]]*Experience:[[:space:]]*(.*)') as experience_label";
const CARD_KEYS = [...CARD_COLS.split(', ').map((c) => c.replace('j.', '')), 'experience_label'];
const cardJob = (id = 'j1', extra = {}) => ({
  id, title: 'Dev', field: 'IT', office: 'Main', skills: [], tags: [],
  location: 'Guyong, Santa Maria, Bulacan', employment_type: 'Full-time',
  work_arrangement: 'On-site', salary_min: 10000, salary_max: 18000,
  vacancies: 1, deadline: null, created_at: '2026-01-01T00:00:00.000Z',
  status: 'published', company_id: EMPLOYER, company_name: 'Acme', logo_path: null,
  experience_label: null,
  ...extra,
});

describe('GET /api/jobs card mode (ADR-065)', () => {
  it('selects only the card columns and returns them with the employer embed', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 1 }] }));
    on((sql) => /^select j\.id, j\.title/.test(sql), () => ({ rows: [cardJob('j1')] }));

    const res = await request(app).get('/api/jobs?fields=card');
    expect(res.status).toBe(200);
    expect(JOB_CARD_COLS).toBe(`${CARD_COLS}, ${EXPERIENCE_LABEL_COL}`);
    const page = callsOf(/^select j\.id, j\.title/)[0];
    expect(page.sql).toContain(`select ${JOB_CARD_COLS}, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at`);
    expect(page.sql).not.toMatch(/j\.\*/);
    // requirements is only read by experience_label — never selected as a column.
    expect(page.sql).not.toMatch(/j\.(description|benefits|instructions)\b/);
    expect(page.sql).not.toContain(', j.requirements');
    const row = res.body.jobs[0];
    expect(CARD_KEYS.every((key) => Object.hasOwn(row, key))).toBe(true);
    expect(row.employers).toMatchObject({ id: EMPLOYER, company_name: 'Acme' });
    for (const excluded of ['description', 'requirements', 'benefits', 'instructions']) {
      expect(row).not.toHaveProperty(excluded);
    }
  });

  it('carries experience_label, null when the posting has no Experience: line', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 2 }] }));
    on((sql) => /^select j\.id, j\.title/.test(sql), () => ({
      rows: [cardJob('j1', { experience_label: '2 years' }), cardJob('j2', { experience_label: null })],
    }));

    const res = await request(app).get('/api/jobs?fields=card');
    expect(res.status).toBe(200);
    expect(res.body.jobs.map((j) => j.experience_label)).toEqual(['2 years', null]);
    expect(callsOf(/^select j\.id, j\.title/)[0].sql).toContain(EXPERIENCE_LABEL_COL);
  });

  it('rejects any other non-empty fields value', async () => {
    const res = await request(app).get('/api/jobs?fields=full');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/select/)).toHaveLength(0);
  });

  it('keeps the full-row default when fields is absent or empty', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 1 }] }));
    on((sql) => /^select j\.\*, e\.company_name/.test(sql), () => ({ rows: [job('j1')] }));

    expect((await request(app).get('/api/jobs')).status).toBe(200);
    expect((await request(app).get('/api/jobs?fields=')).status).toBe(200);
    expect(callsOf(/^select j\.\*, e\.company_name/)).toHaveLength(2);
  });
});

// The experience filter mirrors jobDisplay.js's Experience:-line bucketing.
// Outcomes are pinned structurally: the mocked pool cannot run the predicate,
// so the test guarantees (a) the exact bucket literals incl. the EN DASH and
// (b) NULL-preserving year extraction, which is what excludes a row whose
// requirements blob has no Experience: line from every bucket.
describe('GET /api/jobs experience filter (ADR-065)', () => {
  it('pins the four buckets byte-identically to the client options', () => {
    expect(EXPERIENCE_BUCKETS).toEqual(['No experience', 'Entry level', '1–3 years', '3+ years']);
    expect(EXPERIENCE_BUCKETS[2].charCodeAt(1)).toBe(0x2013); // EN DASH, not '-'
  });

  it('filters requirements by the Experience line and excludes rows without one', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 0 }] }));
    on((sql) => /^select j\.\*, e\.company_name/.test(sql), () => ({ rows: [] }));
    for (const bucket of EXPERIENCE_BUCKETS) {
      const res = await request(app).get('/api/jobs').query({ experience: bucket });
      expect(res.status).toBe(200);
    }
    const pages = callsOf(/^select j\.\*, e\.company_name/);
    expect(pages).toHaveLength(4);
    expect(pages.map((c) => c.params[1])).toEqual(EXPERIENCE_BUCKETS);

    const sql = pages[2].sql;
    expect(sql).toContain("substring(j.requirements from '(?n)^[[:space:]]*Experience:[[:space:]]*(.*)')");
    expect(sql).toContain("nullif((regexp_match(substring(j.requirements from");
    expect(sql).toContain("[1], '')::int");
    expect(sql).not.toContain('coalesce((regexp_match'); // ''::int would raise 22P02, not exclude
    expect(sql).toContain("then substring(j.requirements from '(?n)^[[:space:]]*Experience:[[:space:]]*(.*)') is not null");
    expect(sql).toContain("ilike any(array['%no experience%','%fresh grad%','%entry%'])");
    expect(sql).toContain("when $2 = 'No experience' then");
    expect(sql).toContain("when $2 = 'Entry level' then");
    expect(sql).toContain("when $2 = '1–3 years' then");
    expect(sql).toContain('between 2 and 3');
    expect(sql).toContain("when $2 = '3+ years' then");
    expect(sql).toContain('> 3');
    // The count query shares the where clause, so total agrees with the page.
    expect(callsOf(/select count\(\*\)::int/)[0].sql).toContain("when $2 = '1–3 years'");
  });

  it('rejects unknown buckets — a hyphen is not the EN DASH value', async () => {
    for (const bucket of ['1-3 years', 'Expert']) {
      const res = await request(app).get('/api/jobs').query({ experience: bucket });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    }
    expect(callsOf(/select/)).toHaveLength(0);
  });
});

describe('GET /api/jobs salary overlap filter (ADR-065)', () => {
  it('salaryMin+salaryMax is an overlap filter; null salary_min matches nothing', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 0 }] }));
    on((sql) => /^select j\.\*, e\.company_name/.test(sql), () => ({ rows: [] }));

    const res = await request(app).get('/api/jobs?salaryMin=15000&salaryMax=25000');
    expect(res.status).toBe(200);
    const page = callsOf(/^select j\.\*, e\.company_name/)[0];
    expect(page.sql).toContain('coalesce(j.salary_max, j.salary_min) >= $2');
    expect(page.sql).toContain('j.salary_min <= $3'); // not coalesced: NULL salary_min → NULL → excluded
    expect(page.sql).not.toContain('coalesce(j.salary_min');
    expect(page.params.slice(1, 3)).toEqual([15000, 25000]);
    expect(callsOf(/select count\(\*\)::int/)[0].sql).toContain('coalesce(j.salary_max, j.salary_min) >= $2');
  });

  it('salaryMax without a numeric salaryMin is a 400 with no DB round-trip', async () => {
    for (const qs of ['salaryMax=25000', 'salaryMin=&salaryMax=25000', 'salaryMin=abc&salaryMax=25000']) {
      const res = await request(app).get(`/api/jobs?${qs}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    }
    expect(callsOf(/select/)).toHaveLength(0);
  });

  it('salaryMin alone keeps the existing at-least filter', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 0 }] }));
    on((sql) => /^select j\.\*, e\.company_name/.test(sql), () => ({ rows: [] }));

    const res = await request(app).get('/api/jobs?salaryMin=15000');
    expect(res.status).toBe(200);
    const page = callsOf(/^select j\.\*, e\.company_name/)[0];
    expect(page.sql).toContain('(j.salary_min >= $2 or j.salary_max >= $3)');
  });
});

// ADR-065 follow-up: JobsBrowser sends field: filters.field (a job_field
// reference value); the route must turn it into an exact predicate. No
// vocabulary guard — job_field values live in dynamic reference data, so an
// unknown value is simply zero rows. The mocked pool cannot execute SQL, so the
// stub applies the predicate the route emitted, slot index and all, to two
// seeded rows: a route that drops q.field returns both and fails.
describe('GET /api/jobs field filter (ADR-065)', () => {
  const FIELD_ROWS = [cardJob('j1', { field: 'IT' }), cardJob('j2', { field: 'Construction' })];
  const fieldQuery = (params, sql) => {
    const m = /j\.field = \$(\d+)/.exec(sql);
    return { rows: m ? FIELD_ROWS.filter((r) => r.field === params[Number(m[1]) - 1]) : FIELD_ROWS };
  };

  it('field filter returns only the matching field', async () => {
    on(/select count\(\*\)::int/, (params, sql) => ({ rows: [{ c: fieldQuery(params, sql).rows.length }] }));
    on((sql) => /^select j\./.test(sql), fieldQuery);

    const res = await request(app).get('/api/jobs').query({ field: 'IT' });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.jobs.map((j) => j.id)).toEqual(['j1']);
    const page = callsOf(/^select j\.\*/)[0];
    expect(page.sql).toContain('j.field = $2'); // status is $1
    expect(page.params[1]).toBe('IT');
    // The count shares the where clause, so total agrees with the page.
    expect(callsOf(/select count\(\*\)::int/)[0].params[1]).toBe('IT');

    // Combined with card mode the predicate survives the column swap.
    const card = await request(app).get('/api/jobs').query({ field: 'IT', fields: 'card' });
    expect(card.status).toBe(200);
    expect(card.body.jobs.map((j) => j.id)).toEqual(['j1']);
    const cardPage = callsOf(/^select j\.id, j\.title/)[0];
    expect(cardPage.sql).toContain(`select ${JOB_CARD_COLS}`);
    expect(cardPage.sql).toContain('j.field = $2');
    expect(card.body.jobs[0]).not.toHaveProperty('description');
  });

  it('an unknown field value is zero rows, not a 400', async () => {
    on(/select count\(\*\)::int/, (params, sql) => ({ rows: [{ c: fieldQuery(params, sql).rows.length }] }));
    on((sql) => /^select j\./.test(sql), fieldQuery);

    const res = await request(app).get('/api/jobs').query({ field: 'Unknown Field' });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
    expect(res.body.jobs).toEqual([]);
  });
});

describe('GET /api/jobs search and location semantics (ADR-065)', () => {
  it('search matches title, description and company_name', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 1 }] }));
    on((sql) => /^select j\.\*, e\.company_name/.test(sql), () => ({ rows: [job('j1')] }));

    const res = await request(app).get('/api/jobs?search=Acme');
    expect(res.status).toBe(200);
    const page = callsOf(/^select j\.\*, e\.company_name/)[0];
    expect(page.sql).toMatch(/j\.title ilike \$2/);
    expect(page.sql).toMatch(/j\.description ilike \$2/);
    expect(page.sql).toMatch(/e\.company_name ilike \$2/);
    expect(page.params[1]).toBe('%Acme%');
  });

  it('location is an exact first comma-part match, not a substring', async () => {
    on(/select count\(\*\)::int/, () => ({ rows: [{ c: 0 }] }));
    on((sql) => /^select j\.\*, e\.company_name/.test(sql), () => ({ rows: [] }));

    const res = await request(app).get('/api/jobs?location=Guyong');
    expect(res.status).toBe(200);
    const page = callsOf(/^select j\.\*, e\.company_name/)[0];
    expect(page.sql).toContain("lower(btrim(split_part(j.location, ',', 1))) = lower($2)");
    expect(page.sql).not.toMatch(/j\.location ilike/);
    expect(page.params[1]).toBe('Guyong');
    expect(callsOf(/select count\(\*\)::int/)[0].sql)
      .toContain("lower(btrim(split_part(j.location, ',', 1))) = lower($2)");
  });
});