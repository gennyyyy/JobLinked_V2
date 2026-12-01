import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });
vi.mock('../mailer.js', () => ({
  sendApplicationStatusEmail: vi.fn().mockResolvedValue(true),
  sendNewApplicationEmail: vi.fn().mockResolvedValue(true),
}));

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';
import { notifyUser, notifyAdmins } from '../util.js';
import { sendApplicationStatusEmail, sendNewApplicationEmail } from '../mailer.js';

const app = makeApp();

function stubPref(row) {
  on((sql) => /from public\.user_preferences where user_id/.test(sql), () => ({ rows: row ? [row] : [], rowCount: row ? 1 : 0 }));
}
function stubInsert() {
  on(/insert into notifications/, () => ({ rows: [], rowCount: 1 }));
}

describe('notifyUser preference gating', () => {
  beforeEach(() => reset());

  for (const type of ['application', 'document', 'accreditation', 'job']) {
    it(`suppresses ${type} when application_updates is false`, async () => {
      stubPref({ application_updates: false, community_announcements: true });
      stubInsert();
      await notifyUser('u1', { type, title: 't', message: 'm' });
      expect(callsOf(/insert into notifications/)).toHaveLength(0);
    });
  }

  it('delivers when application_updates is true', async () => {
    stubPref({ application_updates: true, community_announcements: true });
    stubInsert();
    await notifyUser('u1', { type: 'application', title: 't', message: 'm' });
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });

  it('delivers when no preference row exists', async () => {
    stubPref(null);
    stubInsert();
    await notifyUser('u1', { type: 'application', title: 't', message: 'm' });
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });

  it('delivers unknown types regardless of preferences', async () => {
    stubPref({ application_updates: false, community_announcements: false });
    stubInsert();
    await notifyUser('u1', { type: 'foo', title: 't', message: 'm' });
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });

  it('suppresses system when community_announcements is false', async () => {
    stubPref({ application_updates: true, community_announcements: false });
    stubInsert();
    await notifyUser('u1', { type: 'system', title: 't', message: 'm' });
    expect(callsOf(/insert into notifications/)).toHaveLength(0);
  });
});

describe('notifyUser email', () => {
  const LINK = '/job-seeker/applications';

  const stubEmail = (row) => on(
    /select coalesce\(\(select email from super_admins/,
    () => ({ rows: row ? [row] : [], rowCount: row ? 1 : 0 })
  );

  beforeEach(() => {
    reset();
    sendApplicationStatusEmail.mockReset().mockResolvedValue(true);
    sendNewApplicationEmail.mockReset().mockResolvedValue(true);
  });

  it('sends nothing when the shared preference gate suppresses the kind', async () => {
    stubPref({ application_updates: false, community_announcements: true });
    stubEmail({ email: 'seeker@example.com', name: 'Ana' });
    await notifyUser('u1', {
      type: 'application', title: 't', message: 'm', link: LINK,
      email: { kind: 'application_status', jobTitle: 'Dev', status: 'Interview' },
    });
    expect(sendApplicationStatusEmail).not.toHaveBeenCalled();
    expect(callsOf(/select coalesce/)).toHaveLength(0);
  });

  it('sends status mail when no preference row exists', async () => {
    stubPref(null);
    stubInsert();
    stubEmail({ email: 'seeker@example.com', name: 'Ana Cruz' });
    await notifyUser('u1', {
      type: 'application', title: 't', message: 'm', link: LINK,
      email: { kind: 'application_status', jobTitle: 'Dev', status: 'Interview' },
    });
    expect(sendApplicationStatusEmail).toHaveBeenCalledTimes(1);
    const arg = sendApplicationStatusEmail.mock.calls[0][0];
    expect(arg).toMatchObject({
      to: 'seeker@example.com', name: 'Ana Cruz', jobTitle: 'Dev', status: 'Interview',
    });
    expect(arg.url.endsWith(LINK)).toBe(true);
  });

  it('dispatches new_application to the employer sender', async () => {
    stubPref(null);
    stubInsert();
    stubEmail({ email: 'employer@example.com', name: 'Bert' });
    await notifyUser('u1', {
      type: 'application', title: 't', message: 'm', link: '/employer/applicants',
      email: { kind: 'new_application', jobTitle: 'Dev' },
    });
    expect(sendNewApplicationEmail).toHaveBeenCalledTimes(1);
    expect(sendApplicationStatusEmail).not.toHaveBeenCalled();
    expect(sendNewApplicationEmail.mock.calls[0][0]).toMatchObject({
      to: 'employer@example.com', name: 'Bert', jobTitle: 'Dev',
    });
  });

  it('skips silently when no role row matches (email resolves null)', async () => {
    stubPref(null);
    stubInsert();
    stubEmail({ email: null, name: null });
    await expect(notifyUser('orphan', {
      type: 'application', title: 't', message: 'm', link: LINK,
      email: { kind: 'application_status', jobTitle: 'Dev', status: 'Interview' },
    })).resolves.toBeUndefined();
    expect(sendApplicationStatusEmail).not.toHaveBeenCalled();
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });

  it('still resolves and inserts when the sender returns false', async () => {
    stubPref(null);
    stubInsert();
    stubEmail({ email: 'seeker@example.com', name: 'Ana' });
    sendApplicationStatusEmail.mockResolvedValueOnce(false);
    await expect(notifyUser('u1', {
      type: 'application', title: 't', message: 'm', link: LINK,
      email: { kind: 'application_status', jobTitle: 'Dev', status: 'Interview' },
    })).resolves.toBeUndefined();
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });

  it('still resolves and inserts when the sender rejects', async () => {
    stubPref(null);
    stubInsert();
    stubEmail({ email: 'seeker@example.com', name: 'Ana' });
    sendApplicationStatusEmail.mockRejectedValueOnce(new Error('smtp down'));
    await expect(notifyUser('u1', {
      type: 'application', title: 't', message: 'm', link: LINK,
      email: { kind: 'application_status', jobTitle: 'Dev', status: 'Interview' },
    })).resolves.toBeUndefined();
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });

  it('sends no mail when no email payload is passed (default)', async () => {
    stubPref(null);
    stubInsert();
    await notifyUser('u1', { type: 'application', title: 't', message: 'm', link: LINK });
    expect(sendApplicationStatusEmail).not.toHaveBeenCalled();
    expect(sendNewApplicationEmail).not.toHaveBeenCalled();
    expect(callsOf(/select coalesce/)).toHaveLength(0);
  });
});

describe('notifyAdmins is ungated', () => {
  beforeEach(() => reset());
  it('inserts for all admins regardless of preferences', async () => {
    on(/select id from super_admins/, () => ({ rows: [{ id: 'a1' }, { id: 'a2' }], rowCount: 2 }));
    stubInsert();
    await notifyAdmins({ type: 'system', title: 't', message: 'm' });
    expect(callsOf(/insert into notifications/)).toHaveLength(1);
  });
});

describe('broadcast excludes opted-out users', () => {
  beforeEach(() => { reset(); resetAuth(); });
  it('query contains the coalesce predicate', async () => {
    const token = loginAs({ id: 'admin-1', role: 'super-admin' });
    on(/insert into notifications/, () => ({ rows: [], rowCount: 2 }));
    const res = await request(app).post('/api/admin/system-notifications')
      .set('Cookie', token).send({ title: 'Hi', message: 'Msg' });
    expect(res.status).toBe(200);
    const inserts = callsOf(/insert into notifications/);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].sql).toContain('left join public.user_preferences p on p.user_id = u.id');
    expect(inserts[0].sql).toContain('where coalesce(p.community_announcements, true)');
  });
});
