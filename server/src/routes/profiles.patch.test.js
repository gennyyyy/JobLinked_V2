import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';
import { makeApp } from '../__tests__/helpers/app.js';

// Contract: PATCH /api/seekers/me | /api/employers/me must not coerce '' to NULL
// for not-null text columns (a blank suffix/middle_name used to 500 the request).
const profilesSrc = readFileSync(path.join(process.cwd(), 'server', 'src/routes/profiles.js'), 'utf8');

describe('profiles PATCH empty-vs-null', () => {
  it('keeps "" for NOT NULL text columns', () => {
    expect(profilesSrc).toContain('REQUIRED_TEXT');
    expect(profilesSrc).toMatch(/value === '' \? \(REQUIRED_TEXT\.has\(c\) \? '' : null\)/);
  });

  it('lists the not-null text columns', () => {
    for (const c of ['first_name', 'middle_name', 'last_name', 'suffix', 'full_name', 'country', 'nationality', 'company_name']) {
      expect(profilesSrc).toContain(`'${c}'`);
    }
  });
});

// String-only names: PATCH /api/seekers/me rejects digits/symbols before any write.
const SEEKER = '11111111-1111-1111-1111-111111111111';

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const priorName = (row) => on(
  /select first_name, middle_name, last_name, suffix, full_name, name_changed_at from job_seekers where id = \$1/,
  () => ({ rows: [row] }),
);
const updateRows = (rows) => on(/update job_seekers set/, () => ({ rows }));
const patchSeeker = (token, body) => request(app).patch('/api/seekers/me').set('Cookie', token).send(body);

describe('profiles PATCH name charset', () => {
  it('400 BAD_REQUEST for a digit in first_name', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    priorName({ first_name: 'ana', middle_name: '', last_name: 'cruz', suffix: '', full_name: 'ana cruz', name_changed_at: null });

    const res = await patchSeeker(token, { first_name: 'ana1' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toBe('first_name may contain only letters, spaces, hyphens, and apostrophes.');
  });

  it('200 for middle_name and a period-bearing suffix', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    priorName({ first_name: 'ana', middle_name: '', last_name: 'cruz', suffix: '', full_name: 'ana cruz', name_changed_at: null });
    updateRows([{ id: SEEKER, middle_name: 'santos', suffix: 'jr.' }]);

    const res = await patchSeeker(token, { middle_name: 'santos', suffix: 'jr.' });

    expect(res.status).toBe(200);
  });

  it('400 BAD_REQUEST for a digit in full_name', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });

    const res = await patchSeeker(token, { full_name: 'juan123' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toBe(
      'full_name may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    );
  });

  it('200 for a legacy full_name carrying a suffix period', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    priorName({ first_name: '', middle_name: '', last_name: '', suffix: '', full_name: 'old name', name_changed_at: null });
    updateRows([{ id: SEEKER, full_name: 'juan dela cruz jr.' }]);

    const res = await patchSeeker(token, { full_name: 'juan dela cruz jr.' });

    expect(res.status).toBe(200);
  });
});
