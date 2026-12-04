import { Router } from 'express';
import { pool } from '../db.js';
import { auth, requireRole } from '../auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { ah, err, audit, isUuid, pageParams, validDay, withTransaction } from '../util.js';
import { ACCOUNT_STATUSES, likeFilter } from './admin-shared.js';
import { sendSystemAnnouncementEmail } from '../mailer.js';
import { appOrigin } from '../appOrigin.js';
import logger from '../logger.js';
import { EMPLOYMENT_TYPES } from './jobs.js';

const router = Router();
const admin = [auth, requireRole('super-admin')];
// ADR-042: one viewer chain per permission key; every route below picks its own.
const viewer = [...admin, requirePermission('dashboard.view')];
// BH-07: applicant/seeker PII reads need users.manage; dashboard.view keeps stats.
const applicantViewer = [...admin, requirePermission('users.manage')];
const accreditationAdmin = [...admin, requirePermission('accreditation.manage')];
const logsAdmin = [...admin, requirePermission('logs.view')];
const notifyAdmin = [...admin, requirePermission('notifications.send')];
const SEEKER_COLS = 'id, full_name, email, phone, barangay_district, skills, employment_status, preferred_position, preferred_location';
// B6: enum-valued filters are validated before they reach Postgres — an
// unknown value raises 22P02 (500) instead of the 400 the contract wants.
const APPLICATION_STATUSES = ['Applied', 'Under Review', 'Interview', 'Accepted', 'Rejected', 'Placed', 'Terminated'];
// Same enum as db/schema.sql's accreditation_status type.
const ACCREDITATION_STATUSES = ['none', 'pending', 'approved', 'rejected', 'resubmission', 'revoked'];
// Employment oversight rows are exactly these two statuses (BH-17).
const EMPLOYMENT_STATUSES = ['Accepted', 'Terminated'];

router.get('/admin/stats', ...viewer, ah(async (req, res) => {
  // One aggregate pass per table (FILTER) instead of 13 separate count(*)
  // queries — job_vacancies 5→1, job_applications 3→1, employers 2→1. Each
  // response key still counts exactly what its old standalone query counted
  // (FILTER conditions copied verbatim); ::int keeps the JSON values numbers
  // like the old Number(bigint) conversion. Queries stay parallel.
  const [s, p, u, e, j, a] = await Promise.all([
    pool.query('select count(*)::int c from job_seekers'),
    pool.query(`select count(*)::int c from employer_accreditations where status = 'pending'`),
    pool.query('select count(*)::int c from notifications where is_read = false and user_id = $1', [req.user.id]),
    pool.query(`select count(*)::int employers, count(*) filter (where accreditation_status = 'approved')::int accredited from employers`),
    pool.query(`select count(*)::int jobs,
        count(*) filter (where status = 'pending')::int pending,
        count(*) filter (where status = 'approved')::int approved,
        count(*) filter (where status = 'published')::int published,
        count(*) filter (where status = 'closed')::int closed,
        count(*) filter (where deadline < current_date and status not in ('closed','archived'))::int expired
      from job_vacancies`),
    pool.query(`select count(*)::int applications,
        count(*) filter (where status = 'Accepted')::int accepted,
        count(*) filter (where status = 'Placed')::int placed
      from job_applications`),
  ]);
  const seekers = s.rows[0].c;
  const pendingAccreditations = p.rows[0].c;
  const unreadNotifications = u.rows[0].c;
  const { employers, accredited: accreditedEmployers } = e.rows[0];
  const { jobs, pending: pendingJobs, approved: approvedJobs, published: activeVacancies, closed: closedJobs, expired: expiredJobs } = j.rows[0];
  const { applications, accepted: acceptedApplicants, placed: placedApplicants } = a.rows[0];
  // ACTIVE_VACANCIES / ACCEPTED_TOTAL / PLACED_TOTAL are the dashboard's
  // report-only counters (plan Phase C Step 5). ACTIVE_VACANCIES counts
  // `published` — employers publish directly (ADR-000); `approvedJobs` is the
  // legacy PESO-review counter and stays for older clients. The two totals
  // alias the camelCase keys above.
  res.json({ seekers, employers, companies: employers, jobs, applications, pendingAccreditations, unreadNotifications,
    pendingJobs, approvedJobs, closedJobs, expiredJobs,
    acceptedApplicants, placedApplicants, accreditedEmployers,
    ACTIVE_VACANCIES: activeVacancies, ACCEPTED_TOTAL: acceptedApplicants, PLACED_TOTAL: placedApplicants });
}));

router.get('/admin/companies', ...viewer, ah(async (req, res) => {
  const pg = pageParams(res, req.query, 25, 500);
  if (!pg) return;
  const vals = [];
  if (req.query.status && !ACCOUNT_STATUSES.includes(req.query.status)) {
    return err(res, 400, 'BAD_REQUEST', `status must be one of ${ACCOUNT_STATUSES.join(', ')}`);
  }
  const cond = req.query.status ? (vals.push(req.query.status), `where status = $1`) : '';
  const total = (await pool.query(`select count(*)::int c from employers ${cond}`, vals)).rows[0].c;
  const privileged = !req.user?.customRoleId || (Array.isArray(req.user?.permissions) && req.user.permissions.includes('users.manage'));
  const cols = privileged ? '*' : 'id, company_name, accreditation_status, status, created_at, updated_at';
  const { rows } = await pool.query(
    `select ${cols} from employers ${cond} order by created_at desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  res.json({ data: rows, total, page: pg.page, pageSize: pg.pageSize });
}));

router.get('/admin/applications', ...applicantViewer, ah(async (req, res) => {
  const { status = null } = req.query;
  const pg = pageParams(res, req.query, 25, 500);
  if (!pg) return;
  // Repeated query keys arrive as arrays; a scalar search is part of the contract.
  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return err(res, 400, 'BAD_REQUEST', 'search must be a string');
  }
  if (req.query.barangay !== undefined && typeof req.query.barangay !== 'string') {
    return err(res, 400, 'BAD_REQUEST', 'barangay must be a string');
  }
  const search = (req.query.search || '').trim();
  const barangay = (req.query.barangay || '').trim();
  const vals = [];
  const conds = [];
  if (status) {
    if (!APPLICATION_STATUSES.includes(status)) {
      return err(res, 400, 'BAD_REQUEST', `status must be one of ${APPLICATION_STATUSES.join(', ')}`);
    }
    vals.push(status); conds.push(`a.status = $${vals.length}`);
  }
  // BH-18: the applications page searched only the seeker's name client-side;
  // match the job and company too, one LIKE-escaped param reused.
  if (search) {
    vals.push(likeFilter(search));
    conds.push(`(s.full_name ilike $${vals.length} or j.title ilike $${vals.length} or e.company_name ilike $${vals.length})`);
  }
  if (barangay) {
    vals.push(barangay);
    conds.push(`lower(btrim(s.barangay_district)) = lower($${vals.length})`);
  }
  const where = conds.length ? `where ${conds.join(' and ')}` : '';
  const base = `from job_applications a join job_vacancies j on j.id = a.job_id
      join employers e on e.id = j.company_id join job_seekers s on s.id = a.seeker_id ${where}`;
  const total = (await pool.query(`select count(*)::int c ${base}`, vals)).rows[0].c;
  const { rows } = await pool.query(
    `select a.*, json_build_object('id', j.id, 'title', j.title, 'location', j.location,
       'employers', json_build_object('company_name', e.company_name)) as job,
     json_build_object(${SEEKER_COLS.split(', ').map((c) => `'${c.trim()}', s.${c.trim()}`).join(', ')}) as seeker ${base}
     order by a.applied_at desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  res.json({ data: rows, total, page: pg.page, pageSize: pg.pageSize });
}));

router.get('/admin/employees', ...applicantViewer, ah(async (req, res) => {
  const pg = pageParams(res, req.query, 25, 500);
  if (!pg) return;
  const { status = '', employment_type = '', search = '' } = req.query;
  const vals = [];
  // Employment oversight only ever covers hires; the filters below narrow it.
  const conds = [`a.status in ('Accepted', 'Terminated')`];
  if (status) {
    if (!EMPLOYMENT_STATUSES.includes(status)) {
      return err(res, 400, 'BAD_REQUEST', `status must be one of ${EMPLOYMENT_STATUSES.join(', ')}`);
    }
    vals.push(status); conds.push(`a.status = $${vals.length}`);
  }
  if (employment_type) {
    if (!EMPLOYMENT_TYPES.includes(employment_type)) {
      return err(res, 400, 'BAD_REQUEST', `employment_type must be one of ${EMPLOYMENT_TYPES.join(', ')}`);
    }
    vals.push(employment_type); conds.push(`j.employment_type = $${vals.length}`);
  }
  if (search) {
    vals.push(likeFilter(search));
    conds.push(`(s.full_name ilike $${vals.length} or j.title ilike $${vals.length} or e.company_name ilike $${vals.length})`);
  }
  const base = `from job_applications a join job_vacancies j on j.id = a.job_id
      join employers e on e.id = j.company_id join job_seekers s on s.id = a.seeker_id
      where ${conds.join(' and ')}`;
  const total = (await pool.query(`select count(*)::int c ${base}`, vals)).rows[0].c;
  const { rows } = await pool.query(
    `select a.*, json_build_object('id', j.id, 'title', j.title, 'company_id', j.company_id,
       'employment_type', j.employment_type, 'location', j.location, 'office', j.office,
       'employers', json_build_object('id', e.id, 'company_name', e.company_name)) as job,
     json_build_object(${SEEKER_COLS.split(', ').map((c) => `'${c.trim()}', s.${c.trim()}`).join(', ')}) as seeker,
     (select json_build_object('start_date', h.start_date, 'end_date', h.end_date, 'is_current', h.is_current, 'created_at', h.created_at)
      from employment_history h where h.application_id = a.id limit 1) as employment
     ${base} order by a.updated_at desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  res.json({ data: rows, total, page: pg.page, pageSize: pg.pageSize });
}));

// BH-17: the oversight tiles must describe the whole workforce, never the
// current page (the old page counted its newest 25 rows). One aggregate pass
// over every Accepted/Terminated application; `types` is a second small
// distinct read so the page's type filter can offer every real value.
router.get('/admin/employees/stats', ...applicantViewer, ah(async (req, res) => {
  const [agg, types] = await Promise.all([
    pool.query(`select count(*)::int total,
        count(*) filter (where a.status = 'Accepted')::int active,
        count(*) filter (where a.status = 'Terminated')::int terminated,
        count(distinct j.company_id)::int employers,
        count(distinct s.barangay_district)::int barangays
      from job_applications a join job_vacancies j on j.id = a.job_id
      join job_seekers s on s.id = a.seeker_id
      where a.status in ('Accepted', 'Terminated')`),
    pool.query(`select distinct j.employment_type from job_applications a
      join job_vacancies j on j.id = a.job_id
      where a.status in ('Accepted', 'Terminated') and j.employment_type is not null
      order by j.employment_type`),
  ]);
  res.json({ ...agg.rows[0], types: types.rows.map((r) => r.employment_type) });
}));

router.get('/admin/accreditations', ...accreditationAdmin, ah(async (req, res) => {
  const pg = pageParams(res, req.query, 25, 500);
  if (!pg) return;
  const { status = '' } = req.query;
  if (status && !ACCREDITATION_STATUSES.includes(status)) {
    return err(res, 400, 'BAD_REQUEST', `status must be one of ${ACCREDITATION_STATUSES.join(', ')}`);
  }
  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return err(res, 400, 'BAD_REQUEST', 'search must be a string');
  }
  const search = (req.query.search || '').trim();
  const vals = [];
  const conds = [];
  if (status) { vals.push(status); conds.push(`a.status = $${vals.length}`); }
  if (search) { vals.push(likeFilter(search)); conds.push(`e.company_name ilike $${vals.length}`); }
  const where = conds.length ? `where ${conds.join(' and ')}` : '';
  const base = `from employer_accreditations a left join employers e on e.id = a.company_id
      left join super_admins s on s.id = a.decided_by ${where}`;
  const total = (await pool.query(`select count(*)::int c ${base}`, vals)).rows[0].c;
  // Pending-first survives server paging (BH-18): the page's review queue is
  // the oldest pending submissions, never whatever landed in the LIMIT window.
  // to_jsonb, not `e as employers`: pg returns a whole-row composite column as
  // the raw record TEXT ('(...)'), so the admin UI got a string instead of the
  // employer object and every row rendered nameless (company_name undefined).
  // Same shape resolveRole already relies on for its profile embeds.
  const { rows } = await pool.query(
    `select a.*, to_jsonb(e) as employers, json_build_object('full_name', s.full_name) as decided_by ${base}
     order by (a.status = 'pending') desc, a.submitted_at desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  res.json({ data: rows, total, page: pg.page, pageSize: pg.pageSize });
}));

// Automated retention job implementing Terms §4 (Protection and Retention —
// read-only): runs on a fixed server-side schedule, no manual trigger and no
// request input. One transaction purges every data class with its own window.
// Accepted / Placed / Terminated are lawfully retained as employment records
// (closing an account does not erase records that must be retained) and feed
// municipal reports (§2); deleting them would falsify placement counts.
// Unread notifications stay (still owed to their user); employment_history and
// employer_accreditations are never purged. Runs as user_id NULL (system) in
// the audit log.
const RETENTION_MONTHS = 12;
const RETENTION_NOTIFICATION_DAYS = 90;
const RETENTION_PENDING_SIGNUP_DAYS = 30;
const RETENTION_AUTH_DAYS = 30;
const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;
const RETAINED_STATUSES = ['Accepted', 'Placed', 'Terminated'];

export async function runRetentionPurge() {
  // B10: every cutoff is computed by Postgres (`now() - make_interval`), never
  // by JS setMonth — that overflows short months (Jan 31 - 12mo lands in early
  // March) and purged rows inside the Terms §4 window on those dates.
  return withTransaction(async (client) => {
    const applications = (await client.query(
      `delete from job_applications where applied_at < now() - make_interval(months => $1) and status not in ('Accepted', 'Placed', 'Terminated')`,
      [RETENTION_MONTHS])).rowCount;
    const auditLogs = (await client.query(
      `delete from audit_logs where created_at < now() - make_interval(months => $1)`,
      [RETENTION_MONTHS])).rowCount;
    // Read only: an unread notification has not reached its user yet.
    const notifications = (await client.query(
      `delete from notifications where is_read = true and created_at < now() - make_interval(days => $1)`,
      [RETENTION_NOTIFICATION_DAYS])).rowCount;
    // Unverified registration forms that never provisioned: PII with no account.
    const pendingSignups = (await client.query(
      `delete from pending_signups where created_at < now() - make_interval(days => $1)`,
      [RETENTION_PENDING_SIGNUP_DAYS])).rowCount;
    const verifications = (await client.query(
      `delete from auth."verification" where "expiresAt" < now() - make_interval(days => $1)`,
      [RETENTION_AUTH_DAYS])).rowCount;
    const sessions = (await client.query(
      `delete from auth."session" where "expiresAt" < now() - make_interval(days => $1)`,
      [RETENTION_AUTH_DAYS])).rowCount;
    // Never-verified signups that never became an account. Guarded so a role
    // row or an outstanding invite is never orphaned; cascades pending_signups.
    const authUsers = (await client.query(
      `delete from auth."user" u
        where u."emailVerified" = false
          and u."createdAt" < now() - make_interval(days => $1)
          and not exists (select 1 from public.job_seekers j where j.id = u.id)
          and not exists (select 1 from public.employers e where e.id = u.id)
          and not exists (select 1 from public.super_admins s where s.id = u.id)
          and not exists (select 1 from public.admin_invites i where i.user_id = u.id)`,
      [RETENTION_PENDING_SIGNUP_DAYS])).rowCount;

    // ADR-060: the purge marker commits or rolls back with the deletes — the
    // transaction client, not the best-effort pool helper.
    await client.query(
      'insert into audit_logs (user_id, action, entity, entity_id, details) values ($1,$2,$3,$4,$5)',
      [null, 'data.purge', 'retention', null, JSON.stringify({
        automated: true,
        monthsOld: RETENTION_MONTHS,
        retainedStatuses: RETAINED_STATUSES,
        deleted: {
          job_applications: applications,
          audit_logs: auditLogs,
          notifications,
          pending_signups: pendingSignups,
          verifications,
          sessions,
          auth_users: authUsers,
        },
      })]);
    return applications;
  });
}

if (process.env.RETENTION_DISABLE !== '1') {
  setInterval(() => {
    runRetentionPurge().catch((e) => logger.error('retention purge failed', { message: e?.message }));
  }, RETENTION_INTERVAL_MS).unref?.();
}

// Actor resolution is precedence-ordered (super-admins → employers →
// job-seekers) and stays scalar subqueries: a role move leaves an inactive row
// in the old table, so a LEFT JOIN could multiply one audit row into several.
// Shared by the SELECT (aliased) and the search predicate.
const actorSql = (col) => `coalesce((select s.${col} from super_admins s where s.id = l.user_id),
         (select e.${col} from employers e where e.id = l.user_id),
         (select j.${col} from job_seekers j where j.id = l.user_id))`;

router.get('/admin/audit-logs', ...logsAdmin, ah(async (req, res) => {
  const pg = pageParams(res, req.query, 500, 2000);
  if (!pg) return;
  const { userId = '', action = '', from = '', to = '' } = req.query;
  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return err(res, 400, 'BAD_REQUEST', 'search must be a string');
  }
  const search = (req.query.search || '').trim();
  const vals = [];
  const conds = [];
  if (userId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return err(res, 400, 'BAD_REQUEST', 'Invalid userId');
    }
    vals.push(userId); conds.push(`l.user_id = $${vals.length}`);
  }
  if (action) { vals.push(likeFilter(action)); conds.push(`l.action ilike $${vals.length}`); }
  // ponytail: naive-local comparison against timestamptz relies on the Postgres session TZ; fixed UTC+8 (PH, no DST) deployment matches today's behavior — make boundaries TZ-explicit if deploying elsewhere
  if (from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !validDay(from)) return err(res, 400, 'BAD_REQUEST', 'from must be a YYYY-MM-DD date');
    vals.push(`${from}T00:00:00`); conds.push(`l.created_at >= $${vals.length}`);
  }
  // ponytail: naive-local comparison against timestamptz relies on the Postgres session TZ; fixed UTC+8 (PH, no DST) deployment matches today's behavior — make boundaries TZ-explicit if deploying elsewhere
  if (to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || !validDay(to)) return err(res, 400, 'BAD_REQUEST', 'to must be a YYYY-MM-DD date');
    vals.push(`${to}T23:59:59.999`); conds.push(`l.created_at <= $${vals.length}`);
  }
  // BH-18: one LIKE-escaped param over the action, entity, entity id, and the
  // same actor name/email coalesces the row already carries.
  if (search) {
    vals.push(likeFilter(search));
    const p = `$${vals.length}`;
    conds.push(`(l.action ilike ${p} or l.entity ilike ${p} or l.entity_id ilike ${p}
      or ${actorSql('full_name')} ilike ${p} or ${actorSql('email')} ilike ${p})`);
  }
  const where = conds.length ? ` where ${conds.join(' and ')}` : '';
  const total = (await pool.query(`select count(*)::int c from audit_logs l${where}`, vals)).rows[0].c;
  // target_name resolves the audited user from entity + entity_id; entity_id is
  // text, so the id compares as text (a non-uuid value can never raise 22P02).
  // Actor precedence matches resolveRole.
  const { rows } = await pool.query(
    `select l.*,
       case l.entity
         when 'super_admins' then (select s.full_name from super_admins s where s.id::text = l.entity_id)
         when 'employers' then (select e.full_name from employers e where e.id::text = l.entity_id)
         when 'job_seekers' then (select j.full_name from job_seekers j where j.id::text = l.entity_id)
       end as target_name,
       ${actorSql('full_name')} as actor_name,
       ${actorSql('email')} as actor_email
     from audit_logs l${where} order by l.created_at desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  res.json({ data: rows, total, page: pg.page, pageSize: pg.pageSize });
}));

// Addendum A: admin reads of seeker profile children.
const seekerChildRead = (sql, order) => ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Seeker not found');
  const { rows } = await pool.query(`select * from ${sql} where seeker_id = $1 order by ${order}`, [req.params.id]);
  res.json(rows);
});
router.get('/admin/seekers/:id/education', ...applicantViewer, seekerChildRead('education', 'id desc'));
router.get('/admin/seekers/:id/experience', ...applicantViewer, seekerChildRead('work_experience', 'id desc'));
router.get('/admin/seekers/:id/employment', ...applicantViewer, seekerChildRead('employment_history', 'created_at desc'));

// System broadcast: one 'system' row per ACTIVE user (fan-out, never a NULL
// user_id — the column is NOT NULL). expires_at lives only in the audit
// details jsonb (notifications has no details column — adding one is DDL,
// needs arch approval).
// ponytail: single multi-row INSERT; per-user queue table if user count explodes
router.post('/admin/system-notifications', ...notifyAdmin, ah(async (req, res) => {
  const { title, message, link = null, expires_at = null } = req.body || {};
  if (!title || !message) return err(res, 400, 'BAD_REQUEST', 'title and message are required');
    if (String(title).length > 200) return err(res, 400, 'BAD_REQUEST', 'title must be 200 characters or fewer');
    if (String(message).length > 2000) return err(res, 400, 'BAD_REQUEST', 'message must be 2000 characters or fewer');
    if (link != null && String(link).length > 500) return err(res, 400, 'BAD_REQUEST', 'link must be 500 characters or fewer');
  const { rowCount } = await pool.query(
    `insert into notifications (user_id, type, title, message, link)
     select id, 'system', $1, $2, $3 from (
       select u.id from (
         select id from job_seekers where status = 'active'
         union all select id from employers where status = 'active'
         union all select id from super_admins where status = 'active') u
       left join public.user_preferences p on p.user_id = u.id
       where coalesce(p.community_announcements, true)) filtered`,
    [title, message, link]);
  void audit(req.user.id, 'notification.broadcast', null, null, { title, expires_at, sent: rowCount });
  res.json({ sent: rowCount });

  // ADR-067: same opt-in predicate as the in-app fan-out above, mailed after the
  // response so SMTP latency never touches it. Each send fails alone.
  void (async () => {
    try {
      const { rows } = await pool.query(
        `select u.email, u.full_name from (
           select id, email, full_name from job_seekers where status = 'active'
           union all select id, email, full_name from employers where status = 'active'
           union all select id, email, full_name from super_admins where status = 'active') u
         left join public.user_preferences p on p.user_id = u.id
         where coalesce(p.community_announcements, true)`);
      const url = link ? appOrigin() + link : null;
      // BH-47: bounded batches of 100 instead of one unbounded sequential loop
      // (and one-at-a-time latency). Each send still fails alone.
      const BATCH = 100;
      for (let i = 0; i < rows.length; i += BATCH) {
        await Promise.all(rows.slice(i, i + BATCH).map(async (r) => {
          if (!r.email) return;
          try {
            await sendSystemAnnouncementEmail({ to: r.email, name: r.full_name, title, message, url });
          } catch { /* next */ }
        }));
      }
    } catch { /* best-effort: the broadcast itself already succeeded and is audited */ }
  })();
}));

export default router;
