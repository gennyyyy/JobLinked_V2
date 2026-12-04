import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf, seedRoleTable } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp, makeHardenedApp } from './helpers/app.js';

// BH-22..25/36: ordinary form edge cases reached Postgres and surfaced as 500s
// (22P02/22007/23514/42703), and `USER_TABLES[role]` answered inherited keys for
// `?role=constructor`. Every case here must be a 400.
const SEEKER = '11111111-1111-1111-1111-111111111111';
const ADMIN = '44444444-4444-4444-4444-444444444444';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const app = makeApp();
// The 415 and SQLSTATE backstops live in app.js's error handler; makeHardenedApp
// IS createApp (the production middleware), unlike makeApp's 400/413 mirror.
const hardened = makeHardenedApp();

const asAdmin = () => loginAs({ id: ADMIN, role: 'super-admin' });
const asSeeker = () => loginAs({ id: SEEKER, role: 'job-seeker' });

beforeEach(() => { reset(); resetAuth(); });

describe('BH-22 — admin job salary must be numeric', () => {
  it('PATCH /api/admin/jobs/:id { salary_min: "abc" } → 400, no update', async () => {
    on(/^select \* from job_vacancies where id = \$1$/, () => ({
      rows: [{ id: JOB, title: 'Dev', salary_min: 10000, salary_max: 20000, status: 'published' }],
    }));
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ salary_min: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'salary_min must be a number' });
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
  });
});

describe('BH-23 — seeker experience/education date and order checks', () => {
  it('POST /api/seekers/me/experience with an unparsable start_date → 400', async () => {
    const res = await request(app).post('/api/seekers/me/experience')
      .set('Cookie', asSeeker())
      .send({ company: 'X', position: 'Y', start_date: 'not-a-date' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'start_date must be a valid date' });
    expect(callsOf(/insert into work_experience/)).toHaveLength(0);
  });

  it('POST /api/seekers/me/experience with end_date before start_date → 400', async () => {
    const res = await request(app).post('/api/seekers/me/experience')
      .set('Cookie', asSeeker())
      .send({ company: 'X', position: 'Y', start_date: '2024-01-01', end_date: '2023-01-01' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/insert into work_experience/)).toHaveLength(0);
  });

  it('POST /api/seekers/me/education with end_year before start_year → 400', async () => {
    const res = await request(app).post('/api/seekers/me/education')
      .set('Cookie', asSeeker())
      .send({ level: 'College', school: 'X', start_year: 2024, end_year: 2020 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/insert into education/)).toHaveLength(0);
  });
});

describe('BH-24 — accreditation fields are employer-only', () => {
  it('PATCH /api/admin/users/<seekerId> { accreditation_status } → 400, no update', async () => {
    seedRoleTable(SEEKER, 'job_seekers', { id: SEEKER, status: 'active' });
    const res = await request(app).patch(`/api/admin/users/${SEEKER}`)
      .set('Cookie', asAdmin())
      .send({ accreditation_status: 'approved' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'accreditation fields are employer-only' });
    expect(callsOf(/^update job_seekers set/)).toHaveLength(0);
  });
});

describe('BH-25 — birthdate is validated on the provisioning boundary', () => {
  it('POST /api/auth/pending-signup rejects a bad birthdate before the account probe', async () => {
    const res = await request(app).post('/api/auth/pending-signup')
      .send({ userId: SEEKER, email: 'a@b.co', role: 'job-seeker', birthdate: 'not-a-date' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'birthdate must be a valid date' });
    expect(callsOf(/select id from auth\."user"/)).toHaveLength(0);
  });
});

describe('BH-36 — reference POST mirrors the PATCH value/sort rules', () => {
  it('POST /api/admin/reference/skill { value: "ok", sort_order: "abc" } → 400, no insert', async () => {
    const res = await request(app).post('/api/admin/reference/skill')
      .set('Cookie', asAdmin())
      .send({ value: 'ok', sort_order: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'sort_order must be an integer 0-9999' });
    expect(callsOf(/insert into reference_data/)).toHaveLength(0);
  });
});

describe('BH-36 — USER_TABLES lookups reject inherited keys', () => {
  it('GET /api/admin/users?role=constructor → 400', async () => {
    const res = await request(app).get('/api/admin/users?role=constructor').set('Cookie', asAdmin());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'Invalid role filter' });
  });

  it('POST /api/admin/users/:id/role { role: "constructor" } → 400', async () => {
    seedRoleTable(SEEKER, 'employers', { id: SEEKER, status: 'active', email: 'u@x.com', full_name: 'U' });
    const res = await request(app).post(`/api/admin/users/${SEEKER}/role`)
      .set('Cookie', asAdmin())
      .send({ role: 'constructor', reason: 'Moved after PESO review.' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'Invalid role' });
    expect(callsOf(/^update employers set status/)).toHaveLength(0);
  });
});

describe('BH-36 — body-parser and SQLSTATE backstops answer 400, not 500', () => {
  it('an unsupported request charset → 400 BAD_REQUEST', async () => {
    const res = await request(hardened).post('/api/jobs/by-ids')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send('{"ids":[]}');
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message: 'Invalid request body' });
  });

  it('a 23514 CHECK violation → 400 BAD_REQUEST', async () => {
    on(/insert into work_experience/, () => {
      const e = new Error('new row violates check constraint');
      e.code = '23514';
      throw e;
    });
    const res = await request(hardened).post('/api/seekers/me/experience')
      .set('Cookie', asSeeker())
      .send({ company: 'X', position: 'Y', start_date: '2024-01-01', end_date: '2024-02-01' });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message: 'Invalid request' });
  });

  it('a 22008 impossible-date overflow → 400 BAD_REQUEST', async () => {
    on(/insert into work_experience/, () => {
      const e = new Error('date/time field value out of range');
      e.code = '22008';
      throw e;
    });
    const res = await request(hardened).post('/api/seekers/me/experience')
      .set('Cookie', asSeeker())
      .send({ company: 'X', position: 'Y', start_date: '2024-01-01', end_date: '2024-02-01' });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message: 'Invalid request' });
  });
});
