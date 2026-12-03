import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// BH-04: a custom role is a permission grant. Deleting its reference_data row
// nulls custom_role_id by FK (on delete set null), and resolveRole reads a null
// tag as break-glass full admin — so BOTH delete paths must refuse while the
// role is still held by a role-table account OR by a pending admin_invites row.
vi.mock('../db.js', async () => {
  const h = await import('./helpers/db.js');
  return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect };
});
vi.mock('../ba.js', async () => {
  const h = await import('./helpers/auth.js');
  return { auth: h.baAuth };
});

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const ADMIN = '44444444-4444-4444-4444-444444444444';
const ROLE_ID = 50;

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const ROLE_ROW = /^select \* from reference_data where id = \$1 and category = 'custom_role'/;
const REF_CATEGORY = /^select category from reference_data where id = \$1/;
// The shared guard's single count over all four reference sites. Deliberately
// stricter than "any count query": it must read super_admins AND admin_invites
// in the same statement, so a three-table count cannot satisfy these tests.
const ROLE_REFS = /^select count\(\*\)::int c from \([\s\S]*from super_admins where custom_role_id = \$1[\s\S]*from admin_invites where custom_role_id = \$1/;
const DELETE_ROLE = /^delete from reference_data where id = \$1 and category = 'custom_role'/;
const DELETE_REF = /^delete from reference_data where id = \$1$/;

const MESSAGE = (n) => `Role is still assigned to ${n} account(s) or invite(s); unassign it first`;

const token = () => loginAs({ id: ADMIN, role: 'super-admin' });
const deleteRole = (id) => request(app).delete(`/api/admin/roles/${id}`).set('Cookie', token());
const deleteRef = (id) => request(app).delete(`/api/admin/reference/${id}`).set('Cookie', token());

describe('DELETE /admin/roles/:id counts role tables AND pending invites', () => {
  it('409 when the role is referenced only by a pending admin_invites row', async () => {
    const invite = { user_id: 'auth-uuid-1', custom_role_id: ROLE_ID };
    on(ROLE_ROW, () => ({ rows: [{ id: ROLE_ID, value: 'Invite-only' }] }));
    on(ROLE_REFS, () => ({ rows: [{ c: 1 }] }));
    // The real FK is `on delete set null`; mirror it so a delete that slips
    // through shows up as the invite losing its grant.
    on(DELETE_ROLE, () => { invite.custom_role_id = null; return { rows: [], rowCount: 1 }; });

    const r = await deleteRole(ROLE_ID);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe(MESSAGE(1));
    expect(r.body.error.message).toContain('invite(s)');
    // No delete statement ran, so the FK never nulls the pending grant.
    expect(callsOf(DELETE_ROLE)).toHaveLength(0);
    expect(invite.custom_role_id).toBe(ROLE_ID);
  });

  it('200 and exactly one delete when the role is unreferenced', async () => {
    on(ROLE_ROW, () => ({ rows: [{ id: ROLE_ID, value: 'Unused' }] }));
    on(ROLE_REFS, () => ({ rows: [{ c: 0 }] }));
    on(DELETE_ROLE, () => ({ rows: [], rowCount: 1 }));

    const r = await deleteRole(ROLE_ID);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ deleted: true });
    expect(callsOf(DELETE_ROLE)).toHaveLength(1);
  });
});

describe('DELETE /admin/reference/:id uses the same custom_role guard', () => {
  it('409 on an assigned custom_role and no delete statement', async () => {
    on(REF_CATEGORY, () => ({ rows: [{ category: 'custom_role' }] }));
    on(ROLE_REFS, () => ({ rows: [{ c: 2 }] }));
    on(DELETE_REF, () => ({ rows: [], rowCount: 1 }));

    const r = await deleteRef(ROLE_ID);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe(MESSAGE(2));
    expect(callsOf(DELETE_REF)).toHaveLength(0);
  });

  it('200 and exactly one delete on an unreferenced custom_role', async () => {
    on(REF_CATEGORY, () => ({ rows: [{ category: 'custom_role' }] }));
    on(ROLE_REFS, () => ({ rows: [{ c: 0 }] }));
    on(DELETE_REF, () => ({ rows: [], rowCount: 1 }));

    const r = await deleteRef(ROLE_ID);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ deleted: true });
    expect(callsOf(ROLE_REFS)).toHaveLength(1);
    expect(callsOf(DELETE_REF)).toHaveLength(1);
  });
});
