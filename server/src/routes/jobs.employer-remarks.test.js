import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// BH-11: `remarks` is PESO's moderation feedback (rendered to admins and
// employers as "PESO feedback"), so an employer must never create it, edit it,
// clear it, or smuggle it through a status transition. Super-admin writes keep
// working: admin-jobs.js has its own allowlist, and the owner route below is
// also reachable by a super-admin through ownOrAdmin.
vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';
import { makeApp } from '../__tests__/helpers/app.js';

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const ADMIN = '44444444-4444-4444-4444-444444444444';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const storedJob = (overrides = {}) => ({
  id: JOB, title: 'Software Developer', status: 'published',
  company_id: EMPLOYER, company_name: 'Acme', logo_path: null, tags: [],
  deadline: null, remarks: 'PESO note', ...overrides,
});

const stubJob = (overrides) =>
  on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [storedJob(overrides)] }));
const stubApproved = () =>
  on(/select accreditation_status from employers/, () => ({ rows: [{ accreditation_status: 'approved' }] }));
const statusWrite = () => callsOf(/update job_vacancies set status = \$2, remarks = \$3/)[0];

describe('BH-11 — employer remarks on POST /jobs', () => {
  it('ignores a body remarks on create and records none through writeStatus', async () => {
    stubJob();
    stubApproved();
    on((sql) => /insert into job_vacancies/.test(sql) && /returning id/.test(sql), () => ({ rows: [{ id: JOB }] }));
    const token = loginAs({ id: EMPLOYER, role: 'employer' });

    const res = await request(app).post('/api/jobs').set('Cookie', token)
      .send({ title: 'Software Developer', status: 'published', remarks: 'Approved by PESO' });

    expect(res.status).toBe(201);
    const insert = callsOf(/insert into job_vacancies/)[0];
    // remarks is not in the employer-writable allowlist...
    expect(insert.sql).not.toMatch(/\bremarks\b/);
    // ...and writeStatus copies its argument onto BOTH the job row and the
    // history row, so create must pass null instead of the body value.
    expect(statusWrite().params).toEqual([JOB, 'published', null]);
  });
});

describe('BH-11 — employer remarks on PATCH /jobs/:id', () => {
  it('drops remarks from an employer patch; the stored PESO feedback survives', async () => {
    stubJob();
    const token = loginAs({ id: EMPLOYER, role: 'employer' });

    const res = await request(app).patch(`/api/jobs/${JOB}`).set('Cookie', token)
      .send({ remarks: 'hacked' });

    expect(res.status).toBe(200);
    expect(res.body.remarks).toBe('PESO note');
    for (const call of callsOf(/update job_vacancies set/)) expect(call.sql).not.toContain('remarks =');
    expect(callsOf(/insert into job_status_history/)).toHaveLength(0);
  });

  it('an employer cannot clear a stored remark with remarks: null', async () => {
    stubJob();
    const token = loginAs({ id: EMPLOYER, role: 'employer' });

    const res = await request(app).patch(`/api/jobs/${JOB}`).set('Cookie', token)
      .send({ remarks: null });

    expect(res.status).toBe(200);
    expect(res.body.remarks).toBe('PESO note');
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
  });

  it('still lets a super-admin write remarks through the owner route', async () => {
    stubJob();
    const token = loginAs({ id: ADMIN, role: 'super-admin' });

    const res = await request(app).patch(`/api/jobs/${JOB}`).set('Cookie', token)
      .send({ remarks: 'admin note' });

    expect(res.status).toBe(200);
    const update = callsOf(/update job_vacancies set/)[0];
    expect(update.sql).toContain('remarks = $2');
    expect(update.params).toEqual([JOB, 'admin note']);
  });
});

describe('BH-11 — employer remarks on POST /jobs/:id/status', () => {
  it('keeps the stored PESO remarks on a transition, in the job row and the history row', async () => {
    stubJob();
    const token = loginAs({ id: EMPLOYER, role: 'employer' });

    const res = await request(app).post(`/api/jobs/${JOB}/status`).set('Cookie', token)
      .send({ status: 'closed', remarks: 'hacked' });

    expect(res.status).toBe(200);
    expect(statusWrite().params).toEqual([JOB, 'closed', 'PESO note']);
    expect(callsOf(/insert into job_status_history/)[0].params).toEqual([JOB, 'closed', 'PESO note', EMPLOYER]);
  });
});
