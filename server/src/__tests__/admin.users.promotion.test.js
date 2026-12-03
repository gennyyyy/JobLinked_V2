import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const ADMIN = '44444444-4444-4444-4444-444444444444';
const U = '55555555-5555-4555-8555-555555555555';

// BH-03: a role move owns TWO records of the user's role — the role-table row
// it upserts and the Better Auth provider signal in auth."user"."role". auth()
// (routes/auth.js) admits a resolved super-admin only when the provider role is
// also 'super-admin', so a promotion that skips the second write locks the
// account out of every /api/admin/* route; a demotion that skips it leaves a
// stale super-admin grant. Invariant this route owns:
// auth."user"."role" = 'super-admin'  <=>  target DB role is super-admin.
const TABLE_ORD = { super_admins: 1, employers: 2, job_seekers: 3 };
const ROLE_LABEL = { super_admins: 'super-admin', employers: 'employer', job_seekers: 'job-seeker' };
const state = {
  rows: { super_admins: [], employers: [], job_seekers: [] },
  authRole: new Map(), // user id -> auth."user"."role" (absent row = legacy target)
};

const app = makeApp();
beforeEach(() => {
  reset(); resetAuth();
  for (const t of Object.keys(state.rows)) state.rows[t] = [];
  state.authRole.clear();
});

const register = () => {
  // findUserTable — status-aware ordering, same as the real SQL: an active row
  // wins, then super-admin → employer → job-seeker.
  on(/select tbl, profile from/, () => {
    const winner = Object.entries(state.rows)
      .flatMap(([t, rows]) => rows.map((r) => ({ ...r, t })))
      .sort((a, b) => (b.status === 'active') - (a.status === 'active') || TABLE_ORD[a.t] - TABLE_ORD[b.t])[0];
    return { rows: winner ? [{ tbl: winner.t, profile: { role: ROLE_LABEL[winner.t], status: winner.status, email: winner.email, full_name: winner.full_name } }] : [] };
  });
  // Break-glass guard: another full admin exists, so a demotion is allowed.
  on(/^select count\(\*\)::int c from super_admins/, () => ({ rows: [{ c: 1 }] }));
  on(/^update (\w+) set status = 'inactive'/, (params, sql) => {
    const row = state.rows[sql.match(/^update (\w+)/)[1]].find((r) => r.id === params[0]);
    if (row) row.status = 'inactive';
    return { rowCount: row ? 1 : 0 };
  });
  on(/^insert into (\w+) \(id, email/, (params, sql) => {
    const t = sql.match(/^insert into (\w+)/)[1];
    const existing = state.rows[t].find((r) => r.id === params[0]);
    if (existing) {
      existing.status = 'active';
      existing.email = params[1];
      existing.full_name = params[2];
      existing.custom_role_id = params[3];
    } else state.rows[t].push({ id: params[0], email: params[1], full_name: params[2], status: 'active', custom_role_id: params[3] });
    return { rows: [{ id: params[0] }], rowCount: 1 };
  });
  // The provider-role statement this route must emit. A legacy target with no
  // auth."user" row is a 0-row update; the move must still succeed.
  on(/^update auth\."user" set "role"/, (params) => {
    if (!state.authRole.has(params[0])) return { rows: [], rowCount: 0 };
    state.authRole.set(params[0], params[1]);
    return { rows: [], rowCount: 1 };
  });
};

const move = (token, role, reason = 'Promoted after PESO review.') => request(app).post(`/api/admin/users/${U}/role`)
  .set('Cookie', token).send(reason ? { role, reason } : { role });

// Recorded call order across begin/statements/commit — `callsOf` keeps the
// original order, so indices compare the upsert against the provider write.
const orderAt = (re) => callsOf(/./).findIndex((c) => re.test(c.sql));

describe('BH-03 — role moves sync the Better Auth provider role', () => {
  it('promote employer → super-admin: provider role set in the same transaction, after the target upsert', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.employers.push({ id: U, email: 'u@x.com', full_name: 'U', status: 'active' });
    state.authRole.set(U, null); // existing account: BA row carries no admin signal
    register();

    const res = await move(token, 'super-admin');
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ id: U, role: 'super-admin' });

    // One transaction only.
    expect(callsOf(/^begin/)).toHaveLength(1);
    expect(callsOf(/^commit/)).toHaveLength(1);

    const writes = callsOf(/^update auth\."user" set "role"/);
    expect(writes).toHaveLength(1);
    expect(writes[0].via).toBe('tx');
    expect(writes[0].sql).toMatch(/^update auth\."user" set "role" = \$2 where "id" = \$1$/);
    expect(writes[0].params).toEqual([U, 'super-admin']);

    // Ordering: source deactivate → target upsert → provider write → commit.
    const providerAt = orderAt(/^update auth\."user" set "role"/);
    expect(providerAt).toBeGreaterThan(orderAt(/^update employers set status = 'inactive'/));
    expect(providerAt).toBeGreaterThan(orderAt(/^insert into super_admins/));
    expect(providerAt).toBeGreaterThan(orderAt(/^begin/));
    expect(providerAt).toBeLessThan(orderAt(/^commit/));
    // The provider signal now satisfies auth()'s super-admin gate.
    expect(state.authRole.get(U)).toBe('super-admin');
  });

  it('demote super-admin → employer: provider role cleared to null', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.super_admins.push({ id: U, email: 'u@x.com', full_name: 'U', status: 'active' });
    state.authRole.set(U, 'super-admin');
    register();

    const res = await move(token, 'employer');
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ id: U, role: 'employer' });

    const writes = callsOf(/^update auth\."user" set "role"/);
    expect(writes).toHaveLength(1);
    expect(writes[0].via).toBe('tx');
    expect(writes[0].params).toEqual([U, null]);
    expect(state.authRole.get(U)).toBeNull();
  });

  it('same-role no-op writes nothing (no provider update, no role-table writes)', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.employers.push({ id: U, email: 'u@x.com', full_name: 'U', status: 'active' });
    register();

    const res = await move(token, 'employer', '');
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ id: U, role: 'employer' });
    expect(callsOf(/^update auth\."user"/)).toHaveLength(0);
    expect(callsOf(/^(update|insert|delete from|begin|commit)/)).toHaveLength(0);
  });

  it('returns the unchanged { id, role } shape on a promote → demote round-trip', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.employers.push({ id: U, email: 'u@x.com', full_name: 'U', status: 'active' });
    state.authRole.set(U, null);
    register();

    const up = await move(token, 'super-admin');
    expect(up.status).toBe(200);
    expect(Object.keys(up.body).sort()).toEqual(['id', 'role']);

    const down = await move(token, 'employer');
    expect(down.status).toBe(200);
    expect(Object.keys(down.body).sort()).toEqual(['id', 'role']);
    expect(state.authRole.get(U)).toBeNull();
  });

  it('legacy target with no auth."user" row: the 0-row provider update does not fail the move', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.employers.push({ id: U, email: 'u@x.com', full_name: 'U', status: 'active' });
    // Deliberately no state.authRole entry — the fake DB answers rowCount 0.
    register();

    const res = await move(token, 'super-admin');
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ id: U, role: 'super-admin' });
    expect(callsOf(/^update auth\."user" set "role"/)).toHaveLength(1);
    expect(callsOf(/^commit/)).toHaveLength(1);
    expect(callsOf(/^rollback/)).toHaveLength(0);
    expect(state.rows.super_admins[0]).toMatchObject({ id: U, status: 'active' });
  });
});
