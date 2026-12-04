import express from 'express';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  resolveRole: vi.fn(async () => ({ role: 'employer', profile: { id: 'user-1', status: 'active', email: 'old@x.com' } })),
  tokenEmail: 'new@x.com',
  userExtra: {},
}));
vi.mock('../db.js', () => ({
  pool: {
    query: mocks.poolQuery,
    connect: async () => ({ query: mocks.poolQuery, release: () => {} }),
  },
}));
vi.mock('../auth.js', () => ({
  // /auth/verify-password is the only route using it and is not under test here.
  auth: (_req, _res, next) => next(),
  tokenAuth: (req, _res, next) => {
    req.user = { id: 'user-1', email: mocks.tokenEmail, ...mocks.userExtra };
    next();
  },
  resolveRole: mocks.resolveRole,
}));
const { default: authRoutes } = await import('./auth.js');

let base, server;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', authRoutes);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  mocks.poolQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 1 });
  mocks.resolveRole.mockReset().mockResolvedValue({ role: 'employer', profile: { id: 'user-1', status: 'active', email: 'old@x.com' } });
  mocks.tokenEmail = 'new@x.com';
  mocks.userExtra = {};
});

const me = () => fetch(`${base}/auth/me`);

describe('auth/me email sync', () => {
  it('syncs differing token email once and audits once; response email is token email', async () => {
    const r = await me();
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.email).toBe('new@x.com');
    const updates = mocks.poolQuery.mock.calls.filter(([sql]) => /update employers/i.test(sql));
    expect(updates).toHaveLength(1);
    expect(updates[0][1]).toEqual(['user-1', 'new@x.com']);
    const audits = mocks.poolQuery.mock.calls.filter(([sql]) => /insert into audit_logs/i.test(sql));
    expect(audits).toHaveLength(1);
  });

  // BH-38: the per-table email unique index can reject the sync when another
  // row already holds the address. That is a conflict to leave for an admin —
  // the request keeps its 200 and the locally stored email.
  it('a conflicting sync (23505) still answers 200 with the stored email', async () => {
    mocks.poolQuery.mockImplementation(async (sql) => {
      if (/update employers/i.test(sql)) {
        const e = new Error('duplicate key value violates unique constraint');
        e.code = '23505';
        throw e;
      }
      return { rows: [], rowCount: 1 };
    });

    const r = await me();

    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.email).toBe('old@x.com');
    // A failed sync must not write an audit row claiming it succeeded.
    const audits = mocks.poolQuery.mock.calls.filter(([sql]) => /insert into audit_logs/i.test(sql));
    expect(audits).toHaveLength(0);
  });

  it('matching emails perform no update and no audit', async () => {
    mocks.tokenEmail = 'old@x.com';
    const r = await me();
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.email).toBe('old@x.com');
    const updates = mocks.poolQuery.mock.calls.filter(([sql]) => /update /i.test(sql));
    expect(updates).toHaveLength(0);
    const audits = mocks.poolQuery.mock.calls.filter(([sql]) => /insert into audit_logs/i.test(sql));
    expect(audits).toHaveLength(0);
  });

  it('token without an email skips entirely', async () => {
    mocks.tokenEmail = undefined;
    const r = await me();
    expect(r.status).toBe(200);
    const updates = mocks.poolQuery.mock.calls.filter(([sql]) => /update /i.test(sql));
    expect(updates).toHaveLength(0);
    const audits = mocks.poolQuery.mock.calls.filter(([sql]) => /insert into audit_logs/i.test(sql));
    expect(audits).toHaveLength(0);
  });

  it('resolveRole returning null -> 404', async () => {
    mocks.resolveRole.mockResolvedValue(null);
    const r = await me();
    expect(r.status).toBe(404);
    expect((await r.json()).error.code).toBe('NOT_FOUND');
  });
});

// ADR-056: a BA session is aal2 iff the signed-in user has a TOTP factor (BA
// issues no session before the factor step); the legacy bearer keeps the JWT
// decode. `source` + `twoFactorEnabled` are carried by resolveSession/tokenAuth.
describe('auth/me aal', () => {
  const jwt = (payload) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

  it('aal2 for a BA session whose user has twoFactorEnabled', async () => {
    mocks.userExtra = { source: 'ba', twoFactorEnabled: true };
    const r = await me();
    expect(r.status).toBe(200);
    expect((await r.json()).aal).toBe('aal2');
  });

  it('aal1 for a BA session without a factor, even with an aal2 JWT header', async () => {
    mocks.userExtra = { source: 'ba', twoFactorEnabled: false };
    const r = await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${jwt({ aal: 'aal2' })}` } });
    expect(r.status).toBe(200);
    expect((await r.json()).aal).toBe('aal1');
  });

  it('keeps the JWT decode for a legacy Supabase bearer', async () => {
    mocks.userExtra = { source: 'supabase', app_metadata: {} };
    const r = await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${jwt({ aal: 'aal2' })}` } });
    expect(r.status).toBe(200);
    expect((await r.json()).aal).toBe('aal2');
  });

  it('keeps the response shape (profile + role + permissions + custom_role_id + aal + logo flags)', async () => {
    const r = await me();
    const body = await r.json();
    expect(Object.keys(body).sort()).toEqual(
      ['aal', 'custom_role_id', 'email', 'has_logo', 'id', 'logo_updated_at', 'permissions', 'role', 'status']);
  });
});