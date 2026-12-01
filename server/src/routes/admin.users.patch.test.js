import { readFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

const adminSrc = readFileSync(path.join(process.cwd(), 'server', 'src/routes/admin-users.js'), 'utf8');

describe('admin users PATCH column filtering', () => {
  it('uses an explicit editable-field allowlist (no mass assignment)', () => {
    expect(adminSrc).toContain('const EDITABLE = new Set');
    expect(adminSrc).not.toContain('information_schema.columns');
  });

  it('builds patch only from validated columns', () => {
    expect(adminSrc).toMatch(/for \(const k of Object\.keys\(body\)\) if \(EDITABLE\.has\(k\)\) patch\[k\] = body\[k\]/);
  });

  it('never writes arbitrary body keys as column names', () => {
    expect(adminSrc).not.toMatch(/const patch = \{ \.\.\.\(req\.body/);
  });

  it('keeps the id/role/created_at exclusions and audit of the filtered keys', () => {
    expect(adminSrc).toContain('delete body.id;');
    expect(adminSrc).toContain('delete body.role;');
    expect(adminSrc).toContain('delete body.created_at;');
    expect(adminSrc).toContain("void audit(req.user.id, 'user.update', table, req.params.id, { fields: keys });");
  });

  it('B13/F2: strips email — a local-only email change desyncs the Supabase login identity', () => {
    expect(adminSrc).toContain('delete body.email;');
  });
});

// Runtime: the name-character guard rejects a bad component before the UPDATE
// runs, while a period stays legal in middle_name/full_name.
const USER_ID = '22222222-2222-4222-8222-222222222222';
const mocks = vi.hoisted(() => ({ poolQuery: vi.fn(), reset: vi.fn() }));
vi.mock('../db.js', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('../ba.js', () => ({ auth: { api: { requestPasswordReset: mocks.reset } } }));
vi.mock('../auth.js', () => ({
  auth: (req, _res, next) => { req.user = { id: 'admin-1', email: 'a@x.com', role: 'super-admin' }; next(); },
  optionalAuth: (_req, _res, next) => next(),
  requireRole: (...roles) => (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient role' } }),
}));
process.env.RETENTION_DISABLE = '1';
const { default: adminRoutes } = await import('./admin-users.js');

let base, server;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', adminRoutes);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  mocks.poolQuery.mockReset();
  mocks.reset.mockReset().mockResolvedValue({ status: true });
});

const patchUser = (body) => fetch(`${base}/admin/users/${USER_ID}`, {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const profileRow = () => ({ rows: [{ tbl: 'job_seekers', profile: {
  status: 'active', id: USER_ID, first_name: 'Juan', middle_name: 'C', last_name: 'Cruz',
  suffix: 'Jr.', full_name: 'Juan C Cruz Jr.',
} }] });
// A name stored before the string-only rule: unchanged values must not 400.
const preRuleProfileRow = () => ({ rows: [{ tbl: 'job_seekers', profile: {
  status: 'active', id: USER_ID, first_name: 'Juan', middle_name: 'Santos2', last_name: 'Cruz',
  suffix: 'Jr.', full_name: 'Juan Santos2 Cruz Jr.',
} }] });

describe('PATCH /admin/users/:id name guard', () => {
  it('400 for a non-letter last_name and no UPDATE is issued', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow());
    const r = await patchUser({ last_name: 'Reyes!' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: {
      code: 'BAD_REQUEST',
      message: 'last_name may contain only letters, spaces, hyphens, and apostrophes.',
    } });
    expect(mocks.poolQuery).toHaveBeenCalledTimes(1); // findUserTable only
  });

  it('200 for a period in middle_name', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow()).mockResolvedValueOnce({ rows: [{ id: USER_ID }] });
    const r = await patchUser({ middle_name: 'M.' });
    expect(r.status).toBe(200);
    expect(mocks.poolQuery.mock.calls[1][0]).toContain('middle_name = $2');
  });

  it('400 for a non-letter full_name and no UPDATE is issued', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow());
    const r = await patchUser({ full_name: 'juan123' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: {
      code: 'BAD_REQUEST',
      message: 'full_name may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    } });
    expect(mocks.poolQuery).toHaveBeenCalledTimes(1);
  });

  it('400 for a period in first_name (period is only legal in middle_name/suffix/full_name)', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow());
    const r = await patchUser({ first_name: 'juan.' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: {
      code: 'BAD_REQUEST',
      message: 'first_name may contain only letters, spaces, hyphens, and apostrophes.',
    } });
    expect(mocks.poolQuery).toHaveBeenCalledTimes(1);
  });

  it('400 for a non-string middle_name and no UPDATE is issued', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow());
    const r = await patchUser({ middle_name: 123 });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: {
      code: 'BAD_REQUEST',
      message: 'middle_name may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    } });
    expect(mocks.poolQuery).toHaveBeenCalledTimes(1);
  });

  it('200 when clearing an optional name with an empty string', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow()).mockResolvedValueOnce({ rows: [{ id: USER_ID }] });
    const r = await patchUser({ middle_name: '' });
    expect(r.status).toBe(200);
  });

  it('200 for a period in full_name', async () => {
    mocks.poolQuery.mockResolvedValueOnce(profileRow()).mockResolvedValueOnce({ rows: [{ id: USER_ID }] });
    const r = await patchUser({ full_name: 'juan cruz jr.' });
    expect(r.status).toBe(200);
  });

  // ADR-058: the client stops sending locked names, but an older client / any
  // caller may still send them unchanged — that must not 400 the whole edit.
  it('200 when an unchanged pre-rule name rides along with an unrelated edit', async () => {
    mocks.poolQuery.mockResolvedValueOnce(preRuleProfileRow()).mockResolvedValueOnce({ rows: [{ id: USER_ID }] });
    const r = await patchUser({ middle_name: 'Santos2', phone: '09171234567' });
    expect(r.status).toBe(200);
    expect(mocks.poolQuery.mock.calls[1][0]).toMatch(/phone = \$\d+/);
  });

  it('400 when the pre-rule name is changed to another invalid value', async () => {
    mocks.poolQuery.mockResolvedValueOnce(preRuleProfileRow());
    const r = await patchUser({ middle_name: 'Santos3' });
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toBe(
      'middle_name may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    );
    expect(mocks.poolQuery).toHaveBeenCalledTimes(1); // findUserTable only
  });
});
