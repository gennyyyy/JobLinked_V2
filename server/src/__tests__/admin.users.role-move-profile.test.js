import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const ADMIN = '44444444-4444-4444-4444-444444444444';
const U = '55555555-5555-4555-8555-555555555555';

// BH-13: a role move used to insert only (id, email, full_name, status,
// custom_role_id) into the target table. The user's phone, address, name parts
// and role-specific profile vanished from the role they now see, and a move to
// employer never opened the pending accreditation that normal provisioning
// creates. This harness models the target tables and the accreditation queue so
// a sparse insert or a missing/duplicated accreditation row is visible.

const TABLE_ORD = { super_admins: 1, employers: 2, job_seekers: 3 };
const ROLE_LABEL = { super_admins: 'super-admin', employers: 'employer', job_seekers: 'job-seeker' };
const state = {
  rows: { super_admins: [], employers: [], job_seekers: [] },
  accreditations: [], // { company_id, status }
};

const app = makeApp();
beforeEach(() => {
  reset(); resetAuth();
  for (const t of Object.keys(state.rows)) state.rows[t] = [];
  state.accreditations = [];
});

// Column/value pairs of the emitted insert, with $n resolved against params.
const insertedRow = (sql, params) => {
  const [, cols, vals] = sql.match(/^insert into \w+ \(([^)]+)\) values \(([^)]+)\)/);
  const row = {};
  cols.split(',').forEach((c, i) => {
    const token = vals.split(',')[i].trim();
    row[c.trim()] = token.startsWith('$')
      ? params[Number(token.slice(1)) - 1]
      : token.replace(/^'|'$/g, '');
  });
  return row;
};

// Only the columns the ON CONFLICT SET list actually names are restored, so a
// SET list that drops the profile extras leaves the stale row untouched.
const upsertColumns = (sql) =>
  (sql.match(/on conflict \(id\) do update set ([\s\S]*)$/i)?.[1] || '')
    .split(',').map((s) => s.trim().match(/^(\w+) =/)?.[1]).filter(Boolean);

const register = () => {
  // findUserTable — the same status-aware winner, and the SAME full row the
  // real `to_jsonb` profile carries (extras included).
  on(/select tbl, profile from/, () => {
    const winner = Object.entries(state.rows)
      .flatMap(([t, rows]) => rows.map((r) => ({ ...r, t })))
      .sort((a, b) => (b.status === 'active') - (a.status === 'active') || TABLE_ORD[a.t] - TABLE_ORD[b.t])[0];
    return { rows: winner ? [{ tbl: winner.t, profile: { ...winner, role: ROLE_LABEL[winner.t] } }] : [] };
  });
  on(/^select count\(\*\)::int c from super_admins/, () => ({ rows: [{ c: 1 }] }));
  on(/^update (\w+) set status = 'inactive'/, (params, sql) => {
    const row = state.rows[sql.match(/^update (\w+)/)[1]].find((r) => r.id === params[0]);
    if (row) row.status = 'inactive';
    return { rowCount: row ? 1 : 0 };
  });
  on(/^insert into (\w+) \(id, email/, (params, sql) => {
    const t = sql.match(/^insert into (\w+)/)[1];
    const incoming = insertedRow(sql, params);
    const existing = state.rows[t].find((r) => r.id === params[0]);
    if (state.rows[t].some((r) => r.email === incoming.email && r.id !== incoming.id)) {
      const e = new Error('duplicate key value violates unique index'); e.code = '23505'; throw e;
    }
    if (existing) {
      for (const col of upsertColumns(sql)) {
        if (col === 'updated_at') continue;
        existing[col] = col === 'status' ? 'active' : incoming[col];
      }
    } else state.rows[t].push({ ...incoming, status: 'active' });
    return { rows: [{ id: params[0] }], rowCount: 1 };
  });
  // The guarded accreditation insert: open a pending row only while none exists.
  // Reading the guard from the SQL keeps the fake honest — dropping `where not
  // exists` from the source makes the duplicate-landing test fail.
  on(/^insert into employer_accreditations/, (params, sql) => {
    const guarded = /where not exists \(select 1 from employer_accreditations where company_id = \$1\)/.test(sql);
    if (state.accreditations.some((a) => a.company_id === params[0])) {
      // Postgres: the guard skips the insert; without it a second row lands.
      if (!guarded) state.accreditations.push({ company_id: params[0], status: 'pending' });
      return { rowCount: guarded ? 0 : 1 };
    }
    state.accreditations.push({ company_id: params[0], status: 'pending' });
    return { rowCount: 1 };
  });
  on(/^update auth\."user" set "role"/, () => ({ rows: [], rowCount: 1 }));
};

const move = (token, role, reason = 'Promoted after PESO review.') => request(app).post(`/api/admin/users/${U}/role`)
  .set('Cookie', token).send({ role, reason });

const accreditationsFor = (id) => state.accreditations.filter((a) => a.company_id === id);

describe('BH-13 — a role move carries the profile into the target table', () => {
  it('job-seeker → employer copies person/address fields (never seeker-only ones) and opens a pending accreditation', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.job_seekers.push({
      id: U, email: 'u@x.com', full_name: 'Maria Santos', first_name: 'Maria', middle_name: 'L',
      last_name: 'Santos', suffix: '', phone: '+639171234567', house_number_unit: '12',
      street_address: 'Rizal St', subdivision_building: 'Green Village', barangay_district: 'Barangay San Antonio',
      city_municipality: 'Pasig', province_state: 'Metro Manila', postal_code: '1600', country: 'Philippines',
      name_changed_at: '2026-01-02T03:04:05.000Z', nationality: 'Filipino', birthdate: '1994-05-06',
      headline: 'Welder', skills: ['welding'], terms_accepted_at: '2026-01-01T00:00:00.000Z',
      terms_version: 'v1', status: 'active', custom_role_id: null,
    });
    register();

    const res = await move(token, 'employer');
    expect(res.status).toBe(200);

    const [insert] = callsOf(/^insert into employers \(id, email/);
    expect(insert).toBeDefined();
    const row = insertedRow(insert.sql, insert.params);
    expect(row).toMatchObject({
      id: U, email: 'u@x.com', full_name: 'Maria Santos',
      first_name: 'Maria', middle_name: 'L', last_name: 'Santos',
      phone: '+639171234567', barangay_district: 'Barangay San Antonio',
      city_municipality: 'Pasig', street_address: 'Rizal St',
      name_changed_at: '2026-01-02T03:04:05.000Z',
    });
    // job_seekers-only columns do not exist on employers and must not be emitted.
    expect(insert.sql).not.toMatch(/nationality|birthdate|headline|skills|preferred_position/);
    // The new employer lands in the review queue exactly like provisioning.
    expect(accreditationsFor(U)).toEqual([{ company_id: U, status: 'pending' }]);
    expect(callsOf(/^insert into employer_accreditations/)[0].via).toBe('tx');
  });

  it('employer → job-seeker copies name/phone/address and omits employer-only columns', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.employers.push({
      id: U, email: 'u@x.com', full_name: 'Juan Dela Cruz', first_name: 'Juan', middle_name: 'P',
      last_name: 'Dela Cruz', suffix: 'Jr.', phone: '+639181112222', house_number_unit: '7',
      street_address: 'Mabini St', subdivision_building: 'Hillcrest', barangay_district: 'Barangay Poblacion',
      city_municipality: 'Makati', province_state: 'Metro Manila', postal_code: '1200', country: 'Philippines',
      name_changed_at: '2026-02-03T04:05:06.000Z', company_name: 'Acme Builders', company_email: 'hr@acme.test',
      industry: 'Construction', representative_email: 'rep@acme.test', representative_position: 'Owner',
      representative_phone: '+639190003333', website: 'https://acme.test', description: 'Builds things.',
      status: 'active', custom_role_id: null,
    });
    register();

    const res = await move(token, 'job-seeker');
    expect(res.status).toBe(200);

    const [insert] = callsOf(/^insert into job_seekers \(id, email/);
    expect(insert).toBeDefined();
    const row = insertedRow(insert.sql, insert.params);
    expect(row).toMatchObject({
      id: U, email: 'u@x.com', full_name: 'Juan Dela Cruz',
      first_name: 'Juan', last_name: 'Dela Cruz', phone: '+639181112222',
      barangay_district: 'Barangay Poblacion', city_municipality: 'Makati',
      name_changed_at: '2026-02-03T04:05:06.000Z',
    });
    expect(insert.sql).not.toMatch(/company_name|company_email|industry|representative_|website|description/);
    // No employer target, no accreditation write.
    expect(callsOf(/^insert into employer_accreditations/)).toHaveLength(0);
  });

  it('moving back onto the deactivated target row restores the copied fields via the upsert SET list', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.job_seekers.push({
      id: U, email: 'u@x.com', full_name: 'Maria Santos', first_name: 'Maria', last_name: 'Santos',
      phone: '+639171234567', barangay_district: 'Barangay San Antonio', city_municipality: 'Pasig',
      country: 'Philippines', status: 'active', custom_role_id: null,
    });
    // The old deactivated row a previous move left behind, with stale values.
    state.rows.employers.push({
      id: U, email: 'u@x.com', full_name: 'Old Name', first_name: 'Stale', last_name: 'Stale',
      phone: '+639000000000', barangay_district: 'Old Barangay', city_municipality: 'Old City',
      country: 'Philippines', status: 'inactive', custom_role_id: null,
    });
    register();

    const res = await move(token, 'employer');
    expect(res.status).toBe(200);

    const [insert] = callsOf(/^insert into employers \(id, email/);
    expect(insert.sql).toMatch(/on conflict \(id\) do update set/);
    expect(upsertColumns(insert.sql)).toEqual(expect.arrayContaining([
      'email', 'full_name', 'status', 'custom_role_id', 'first_name', 'last_name',
      'phone', 'barangay_district', 'city_municipality', 'updated_at',
    ]));
    expect(state.rows.employers[0]).toMatchObject({
      first_name: 'Maria', last_name: 'Santos', phone: '+639171234567',
      barangay_district: 'Barangay San Antonio', city_municipality: 'Pasig', status: 'active',
    });
  });

  it('does not open a second accreditation when the company already has one', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    state.rows.job_seekers.push({ id: U, email: 'u@x.com', full_name: 'Maria Santos', status: 'active' });
    state.accreditations.push({ company_id: U, status: 'approved' });
    register();

    const res = await move(token, 'employer');
    expect(res.status).toBe(200);

    // The insert is guarded by `where not exists`, so the existing row stands.
    expect(callsOf(/^insert into employer_accreditations/)[0].sql)
      .toContain('where not exists (select 1 from employer_accreditations where company_id = $1)');
    expect(accreditationsFor(U)).toEqual([{ company_id: U, status: 'approved' }]);
  });
});
