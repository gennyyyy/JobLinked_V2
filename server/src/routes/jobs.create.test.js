import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// BH-10: a created-and-published post may not carry a deadline before today
// (Asia/Manila); a draft may. A fee-held post becomes `pending`, not
// `published`, so the floor does not apply to it.
vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';
import { makeApp } from '../__tests__/helpers/app.js';

// Contract test: POST /jobs publishes directly (ADR-000, no PESO review gate).
// Reads source text so no DB/auth env is needed.
const srv = (p) => readFileSync(path.join(process.cwd(), 'server', p), 'utf8');
const jobsSrc = srv('src/routes/jobs.js');
const utilSrc = srv('src/util.js');

const createStart = jobsSrc.indexOf("router.post('/jobs',");
const createEnd = jobsSrc.indexOf('router.', createStart + 1);
const create = jobsSrc.slice(createStart, createEnd === -1 ? undefined : createEnd);

// The shared helper the create path routes through (stamps published_at + history).
const wsStart = jobsSrc.indexOf('export async function writeStatus');
const writeStatus = jobsSrc.slice(wsStart, jobsSrc.indexOf('\n}', wsStart));

describe('jobs create direct publish', () => {
  it('maps non-draft creates to published, drafts to draft', () => {
    expect(createStart).toBeGreaterThan(-1);
    expect(create).toContain("const status = b.status === 'draft' ? 'draft' : 'published';");
  });

  it('may produce pending only when the fee filter holds a post', () => {
    expect(create).toContain("finalStatus = held && status === 'published' ? 'pending' : status");
  });

  it('writes status through writeStatus inside the withTransaction block (S6)', () => {
    // BH-11: remarks is PESO-only, so create never passes the employer body.
    expect(create).toContain('await writeStatus(client, jobId, finalStatus, null, req.user.id)');
    expect(create).toContain('await withTransaction(async (client) => {');
    expect(create.indexOf('writeStatus(client, jobId')).toBeGreaterThan(create.indexOf('withTransaction'));
    // One history row only: the direct insert is gone, writeStatus owns it.
    expect(create).not.toContain('insert into job_status_history');
    expect(writeStatus.match(/insert into job_status_history/g)?.length).toBe(1);
  });

  it('stamps published_at via the shared helper and returns the job with 201', () => {
    expect(writeStatus).toContain("published: 'published_at'");
    expect(create).toContain('status(201)');
  });

  it('fans out an informational (non-gating) publish notice, not a review request', () => {
    expect(create).toContain('notifyAdmins');
    expect(create).toContain("title: 'Job published'");
    expect(create).toContain('notifyMatchingSeekers(job)');
    expect(create.indexOf('notifyMatchingSeekers(job)')).toBeGreaterThan(create.indexOf('void audit('));
    expect(jobsSrc).not.toContain('Job awaiting review');
  });

  it('transaction begin/commit/rollback live once in util.js withTransaction', () => {
    expect(utilSrc).toContain('export async function withTransaction(fn)');
    expect(utilSrc).toMatch(/await client\.query\('begin'\)/);
    expect(utilSrc).toMatch(/await client\.query\('commit'\)/);
    expect(utilSrc).toMatch(/await client\.query\('rollback'\)/);
    expect(utilSrc).toContain('client.release()');
  });
});

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const app = makeApp();

const jobRow = (status, deadline) => ({
  id: JOB, title: 'Software Developer', status, company_id: EMPLOYER,
  company_name: 'Acme', logo_path: null, tags: [], deadline,
});

// Canned DB for a successful create: accredited employer, INSERT returns JOB,
// the reload returns the stored row.
const stubCreate = (status, deadline) => {
  on(/select accreditation_status from employers/, () => ({ rows: [{ accreditation_status: 'approved' }] }));
  on((sql) => /insert into job_vacancies/.test(sql) && /returning id/.test(sql), () => ({ rows: [{ id: JOB }] }));
  on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [jobRow(status, deadline)] }));
};

const createJob = (token, body) =>
  request(app).post('/api/jobs').set('Cookie', token).send(body);

describe('POST /jobs deadline floor (BH-10)', () => {
  beforeEach(() => { reset(); resetAuth(); });

  it('400 BAD_REQUEST for a published post with a past deadline, before any write', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    stubCreate('published', '2000-01-01');
    const res = await createJob(token, { title: 'Software Developer', status: 'published', deadline: '2000-01-01' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be today or later' });
    expect(callsOf(/insert into job_vacancies/)).toHaveLength(0);
    expect(callsOf(/begin/)).toHaveLength(0);
  });

  it('201 for a draft carrying the same past deadline', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    stubCreate('draft', '2000-01-01');
    const res = await createJob(token, { title: 'Software Developer', status: 'draft', deadline: '2000-01-01' });
    expect(res.status).toBe(201);
    expect(callsOf(/insert into job_vacancies/)).toHaveLength(1);
  });

  it('201 for published with no deadline or a future deadline', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    for (const deadline of [null, '2999-01-01']) {
      reset();
      stubCreate('published', deadline);
      const res = await createJob(token, { title: 'Software Developer', status: 'published', deadline });
      expect(res.status).toBe(201);
    }
    expect(callsOf(/insert into job_vacancies/)).toHaveLength(1);
  });

  // A held post lands in pending, not published — the floor must not reject it.
  it('201 and pending (not 400) when the fee filter holds a post with a past deadline', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    stubCreate('pending', '2000-01-01');
    const res = await createJob(token, {
      title: 'Software Developer', status: 'published', deadline: '2000-01-01',
      description: 'Payment is discussed at the interview.',
    });
    expect(res.status).toBe(201);
    expect(callsOf(/insert into job_vacancies/)[0].params).toContain('pending');
  });
});

// NP-01: Date.parse rolls 2026-02-31 into March, so the impossible day reached
// the `date` column and 22008'd into a 500. The guard must reject the calendar.
describe('POST /jobs deadline calendar check (NP-01)', () => {
  beforeEach(() => { reset(); resetAuth(); });

  it.each(['2026-02-31', '2026-02-29'])('400 BAD_REQUEST for deadline %s, before any write', async (deadline) => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await createJob(token, { title: 'Software Developer', deadline });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be a valid date' });
    expect(callsOf(/insert into job_vacancies/)).toHaveLength(0);
  });
});
