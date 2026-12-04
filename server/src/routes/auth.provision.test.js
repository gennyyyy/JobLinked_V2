import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { reset, callsOf } from '../__tests__/helpers/db.js';
import { sessionOnly, resetAuth } from '../__tests__/helpers/auth.js';
import { makeApp } from '../__tests__/helpers/app.js';

// Contract test: POST /api/auth/provision accepts employment_status on the
// PERSON allowlist and persists it to job_seekers. Reads source text so no
// DB/auth env is needed.
const srv = (p) => readFileSync(path.join(process.cwd(), 'server', p), 'utf8');
const authSrc = srv('src/routes/auth.js');

describe('provision employment_status', () => {
  it("allow-lists 'employment_status' on PERSON", () => {
    expect(authSrc).toContain("'employment_status'");
  });

  it('persists employment_status in the job_seekers INSERT', () => {
    expect(authSrc).toContain('employment_status');
    expect(authSrc).toMatch(/insert into job_seekers[\s\S]*employment_status/);
  });

  it("rejects non-whitelisted values with 400 BAD_REQUEST and stores null when empty", () => {
    expect(authSrc).toContain('BAD_REQUEST');
    expect(authSrc).toMatch(/Employed.*Unemployed.*Underemployed.*Fresh Graduate.*Student/s);
  });
});

describe('provision custom_role_id', () => {
  it('validates the id against the custom_role catalog', () => {
    expect(authSrc).toMatch(/category = 'custom_role'/);
  });
  it('persists custom_role_id on the role insert', () => {
    expect(authSrc).toMatch(/insert into job_seekers[\s\S]*custom_role_id/);
  });
  it('fails closed on an unresolvable or non-numeric tag instead of widening to break-glass (R10-01)', () => {
    // Scope the assertion to provision: the pre-auth pending-signup endpoint
    // legitimately answers BAD_REQUEST when a client sends custom_role_id.
    const provisionSrc = authSrc.slice(authSrc.indexOf("router.post('/auth/provision'"));
    expect(provisionSrc).toContain('INVITE_INCOMPLETE');
    expect(provisionSrc).not.toMatch(/custom_role_id[\s\S]{0,120}BAD_REQUEST/);
  });
  it('reads the full-admin sentinel 0 as null (R10-02)', () => {
    expect(authSrc).toMatch(/Number\(rawTag\) === 0/);
  });
  it('reads the tag from app_metadata only, never the request body (G-01)', () => {
    expect(authSrc).toContain('req.user.app_metadata');
    expect(authSrc).not.toMatch(/b\.custom_role_id/);
  });
});

// Task 9: names are validated on the MERGED profile, so an invite/pending row
// written before the rule fails closed instead of reaching a role table.
describe('provision name guard', () => {
  it('checks NAME_FIELDS plus full_name on the merged profile before the person loop', () => {
    const provisionSrc = authSrc.slice(authSrc.indexOf("router.post('/auth/provision'"));
    const guard = provisionSrc.indexOf('nameFieldError(f, p[f])');
    const loop = provisionSrc.indexOf('for (const k of PERSON)');
    expect(authSrc).toMatch(/import \{ NAME_FIELDS, nameFieldError \} from '\.\.\/nameChange\.js'/);
    expect(guard).toBeGreaterThan(-1);
    expect(loop).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(loop);
  });
});

// ADR-056 decision 7 / Review Focus 6: the pending grant lives in the
// server-only admin_invites table. The request body can never widen it.
describe('provision admin_invites grant', () => {
  it('takes the role from the invite row, the body only as the no-invite fallback', () => {
    expect(authSrc).toMatch(/const role = invite \? invite\.role : \(b\.role \?\? pending\?\.role\);/);
    expect(authSrc).not.toMatch(/b\.custom_role_id/);
  });

  it('reads the invite and claims it with a delete-returning', () => {
    expect(authSrc).toMatch(/select \* from public\.admin_invites where user_id = \$1/);
    expect(authSrc).toMatch(/delete from public\.admin_invites where user_id = \$1 returning \*/);
  });

  it('gates super-admin on the provider signal per session source', () => {
    expect(authSrc).toContain("req.user.source === 'ba' ? req.user.role : req.user.app_metadata?.role");
  });

  it("resolves the invite's grant on the transaction connection", () => {
    expect(authSrc).toMatch(/const grant = await client\.query\(/);
  });

  it('answers the existing row before the invite is consumed', () => {
    const existing = authSrc.indexOf('const existing = await resolveRole');
    const claim = authSrc.indexOf('delete from public.admin_invites');
    expect(existing).toBeGreaterThan(0);
    expect(existing).toBeLessThan(claim);
  });
});

// NP-01: Date.parse rolls 2026-02-31 into March, so the impossible day reached
// the `date` column and Postgres answered SQLSTATE 22008 → HTTP 500.
describe('provision birthdate calendar check (NP-01)', () => {
  const SEEKER = '11111111-1111-4111-8111-111111111111';
  const app = makeApp();
  beforeEach(() => { reset(); resetAuth(); });

  it.each(['2026-02-31', '2026-02-29'])('400 BAD_REQUEST for birthdate %s, no insert', async (birthdate) => {
    const res = await request(app).post('/api/auth/provision')
      .set('Cookie', sessionOnly({ id: SEEKER }))
      .send({ role: 'job-seeker', terms_accepted: true, first_name: 'Ana', last_name: 'Cruz', birthdate });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'birthdate must be a valid date' });
    expect(callsOf(/insert into job_seekers/)).toHaveLength(0);
  });
});
