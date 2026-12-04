import { Router } from 'express';
import logger from '../logger.js';
import { pool } from '../db.js';
import { auth, optionalAuth, requireRole } from '../auth.js';
import { ah, err, audit, notifyAdmins, notifyUser, isUuid, likeEscape, normalizeTags, pageParams, withTransaction } from '../util.js';
import { scanJob, FEE_BLOCK_TERMS, FEE_HOLD_TERMS } from '../services/jobFeeFilter.js';
import { validateJobVocabulary } from '../vocabulary.js';
import { rankPool } from '../matching/score.js';

const router = Router();
const JOB_STATUSES = ['draft', 'pending', 'approved', 'rejected', 'published', 'closed', 'archived'];
// Employer writes must not set the PESO review statuses — pending/approved/
// rejected belong to the admin review flow (audit noise + a job that can jump
// the accreditation gate). Owners get this set; super-admins keep the full
// enum. No employer UI sends the review values (JobPosts: draft/published/
// closed/archived only).
const EMPLOYER_JOB_STATUSES = ['draft', 'published', 'closed', 'archived'];
const jobStatusesFor = (user) => (user?.role === 'super-admin' ? JOB_STATUSES : EMPLOYER_JOB_STATUSES);
const JOB_ARRANGEMENTS = ['On-site', 'Remote / Work from home', 'Hybrid'];
// One canonical employment_type list (ADR-046): mirrors db/seed.sql and the
// job_vacancies CHECK in db/migrations/012_normalize_fixes.sql + schema.sql.
// admin-jobs.js and the employer form import this constant — change the list
// only via a migration plus its schema.sql sync, never a lone app edit.
export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contractual', 'Seasonal', 'Casual', 'Job Order', 'Project-based', 'Internship'];
// 24 Santa Maria, Bulacan barangays — mirror of frontend SANTA_MARIA_BARANGAYS.
export const JOB_LOCATIONS = ['Bagbaguin', 'Balasing', 'Buenavista', 'Bulac', 'Camangyanan', 'Catmon', 'Cay Pombo', 'Caysio', 'Guyong', 'Lalakhan', 'Mag-asawang Sapa', 'Mahabang Parang', 'Manggahan', 'Parada', 'Poblacion', 'Pulong Buhangin', 'San Gabriel', 'San Jose Patag', 'San Vicente', 'Santa Clara', 'Santa Cruz', 'Silangan', 'Tabing Bakod', 'Tumana'];
export function isValidJobLocation(loc) {
  if (loc == null || loc === '') return true;
  const part = String(loc).split(',')[0].trim().toLowerCase();
  return JOB_LOCATIONS.some((b) => b.toLowerCase() === part);
}
const ORDER_COLS = ['created_at', 'updated_at', 'salary_min', 'salary_max', 'title', 'deadline', 'published_at'];
// The employer form stores experience as a prefixed line inside requirements
// (jobPostFields.js); mirror jobDisplay.js /^\s*Experience:\s*(.*)$/im.
// ponytail: regex-on-requirements, structured experience_level column is the
// upgrade if this needs indexing.
const EXP_LINE_SQL = "substring(j.requirements from '(?n)^[[:space:]]*Experience:[[:space:]]*(.*)')";
// ADR-065: card mode selects exactly the columns JobCard renders — never j.*,
// so list payloads stop carrying the description/requirements/benefits/
// instructions text blobs. experience_label keeps the card's experience badge
// without the requirements blob (jobDisplay.js prefers it over re-parsing).
// Exported for POST /jobs/by-ids (card + requirements) and admin-jobs.js.
export const JOB_CARD_COLS = 'j.id, j.title, j.field, j.office, j.skills, j.tags, j.location, j.employment_type, j.work_arrangement, j.salary_min, j.salary_max, j.vacancies, j.deadline, j.created_at, j.status, j.company_id'
  + `, ${EXP_LINE_SQL} as experience_label`;
// ranked=1 ranks one bounded pool per request (same cap as AI-match
// MAX_CANDIDATES) and slices pages from the order.
// ponytail: fixed cap — real pagination over the pool if pools ever grow past it.
const RANK_POOL_CAP = 3000;

// ADR-065 experience buckets — byte-identical to EXPERIENCE_OPTIONS in
// JobsBrowser.jsx. '1–3 years' carries an EN DASH; a hyphen is a different value.
export const EXPERIENCE_BUCKETS = ['No experience', 'Entry level', '1–3 years', '3+ years'];
// NULL-preserving years extraction: no Experience line (or no digits) → NULL,
// so every bucket comparison is NULL and the row matches nothing. Coalescing to
// '' would raise 22P02 on the ::int cast instead of excluding the row.
const EXP_YEARS_SQL = `nullif((regexp_match(${EXP_LINE_SQL}, '\\d+'))[1], '')::int`;
const experienceBucketSql = (p) => `(case
  when ${p} = 'No experience' then ${EXP_LINE_SQL} is not null
    and (${EXP_LINE_SQL} ilike any(array['%no experience%','%fresh grad%','%entry%']) or ${EXP_YEARS_SQL} = 0)
  when ${p} = 'Entry level' then ${EXP_YEARS_SQL} = 1
  when ${p} = '1–3 years' then ${EXP_YEARS_SQL} between 2 and 3
  when ${p} = '3+ years' then ${EXP_YEARS_SQL} > 3
end)`;
const isNumericParam = (v) => v != null && v !== '' && !Number.isNaN(Number(v));

// profile_images.updated_at is the logo version: a replaced/removed logo moves
// the URL, so cards never serve a stale cached image. accreditation_status is
// embedded verbatim (BH-29): the client renders the verified badge only for
// 'approved', never from the mere presence of a job.
const embed = (j) => ({ ...j, employers: j.company_id ? { id: j.company_id, company_name: j.company_name, logo_path: j.logo_path, logo_updated_at: j.logo_updated_at, accreditation_status: j.accreditation_status ?? null } : null });

// BH-37: `remarks` is PESO moderation feedback (approval/rejection notes), not
// public job data. Public list/detail/by-ids rows select `j.*`, so strip it
// unless the caller is a super-admin or the owning employer. The employer card
// branch opts back in for owner/admin at the query level (see that route).
const withVisibleRemarks = (job, user) => {
  if (job && !(user && (user.role === 'super-admin' || job.company_id === user.id))) delete job.remarks;
  return job;
};

async function loadJob(id) {
  if (!isUuid(id)) return null; // S1: 404, not a 22P02 500
  const { rows } = await pool.query(
    `select j.*, e.company_name, e.status as employer_status, e.accreditation_status, e.logo_path, i.updated_at as logo_updated_at from job_vacancies j
     left join employers e on e.id = j.company_id
     left join profile_images i on i.owner_id = e.id and i.kind = 'employer-logo'
     where j.id = $1`, [id]);
  return rows[0] || null;
}

// BH-09/A5: `deadline` is a DATE column and db.js keeps DATE values as
// YYYY-MM-DD strings, so compare calendar days — today is Manila's, not the
// server's, matching what seekers see. No deadline never expires.
const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const isPastDeadline = (deadline) => Boolean(deadline) && String(deadline).slice(0, 10) < manilaToday();

// BH-10: the same calendar-day rule at the publish boundary — creating a post
// as published or transitioning into published needs today-or-later. A draft
// may carry a past deadline, and a content-only edit of a published post is
// not gated (fixing the date is allowed; publishing is what needs a future one).
export const deadlineFloorError = (deadline) => (!deadline ? null : isPastDeadline(deadline) ? 'deadline must be today or later' : null);

// Public job visibility (BH-06/D4, BH-09/A5): a published post is readable by
// everyone only while its employer is active + PESO-accredited and its
// deadline has not passed. An expired, suspended or de-accredited post stays
// visible to the owner and a super-admin (read-time gate — nothing is
// auto-unpublished). Non-published posts are unchanged: owner or super-admin.
export function canViewJob(job, user) {
  if (!job) return false;
  const ownerOrAdmin = Boolean(user && (user.role === 'super-admin' || job.company_id === user.id));
  if (job.status === 'published') {
    return ownerOrAdmin || (job.employer_status === 'active' && job.accreditation_status === 'approved' && !isPastDeadline(job.deadline));
  }
  return ownerOrAdmin;
}

// The public list only ever shows 'published'. A caller-supplied status is
// honoured only for a super-admin — everyone else (anon included) is pinned
// to 'published', so drafts/pending/rejected can't be enumerated.
export function listStatusFor(requestedStatus, user) {
  return user?.role === 'super-admin' ? (requestedStatus || 'published') : 'published';
}

router.get('/public/stats', ah(async (_req, res) => {
  const { rows: [stats] } = await pool.query(
    `select
       (select count(*)::int from job_vacancies
        where status = 'published' and (deadline is null or deadline >= current_date)) as open_jobs,
       (select count(*)::int from employers where status = 'active') as employers,
       (select count(*)::int from job_seekers where status = 'active') as job_seekers,
       (select count(distinct lower(btrim(location)))::int from job_vacancies
        where status = 'published' and (deadline is null or deadline >= current_date)
          and nullif(btrim(location), '') is not null) as barangays_covered`
  );
  res.set('Cache-Control', 'no-store');
  res.json({
    openJobs: stats.open_jobs,
    employers: stats.employers,
    jobSeekers: stats.job_seekers,
    barangaysCovered: stats.barangays_covered,
  });
}));

const ownOrAdmin = async (req, res, job) => {
  if (!job) { err(res, 404, 'NOT_FOUND', 'Job not found'); return null; }
  if (req.user.role !== 'super-admin' && job.company_id !== req.user.id) {
    err(res, 403, 'FORBIDDEN', 'Not your job posting');
    return null;
  }
  return job;
};

router.get('/jobs', optionalAuth, ah(async (req, res) => {
  const q = req.query;
  // ADR-065: card mode is an opt-in column swap — any other value is a typo.
  if (q.fields && q.fields !== 'card') return err(res, 400, 'BAD_REQUEST', "fields must be 'card'");
  // Profile ranking is opt-in and seeker-only: anonymous/other roles and
  // typo'd values fail before any DB work. Absent/empty ranked = today's path.
  if (q.ranked != null && q.ranked !== '' && q.ranked !== '1') return err(res, 400, 'BAD_REQUEST', 'ranked must be 1');
  if (q.ranked === '1' && req.user?.role !== 'job-seeker') return err(res, 400, 'BAD_REQUEST', 'ranked=1 requires a signed-in job-seeker');
  // B7: the shared pageParams guard — Number() (not parseInt — '1e21' must not
  // silently parse), junk → 400, then clamped so an absurd page cannot
  // overflow the SQL OFFSET. Public list keeps its 10/100 defaults.
  const pg = pageParams(res, q, 10);
  if (!pg) return;
  // B6: an enum-valued status (super-admin only; everyone else is pinned to
  // 'published') must be a real job_status, not a 22P02 500.
  if (req.user?.role === 'super-admin' && q.status && !JOB_STATUSES.includes(q.status)) {
    return err(res, 400, 'BAD_REQUEST', `status must be one of ${JOB_STATUSES.join(', ')}`);
  }
  const safePage = pg.page;
  const safeSize = pg.pageSize;
  const status = listStatusFor(q.status, req.user);
  const [oc, od] = String(q.order || 'created_at.desc').split('.');
  const orderCol = ORDER_COLS.includes(oc) ? oc : 'created_at';
  const orderDir = od === 'asc' ? 'asc' : 'desc';
  const where = ['j.status = $1'];
  const vals = [status];
  // Public/seeker lists never show an expired post, nor one from a suspended or
  // unaccredited employer (BH-06); the super-admin ledger keeps every status.
  // Appended before whereSql so count and page agree.
  if (req.user?.role !== 'super-admin') {
    where.push('(j.deadline is null or j.deadline >= current_date)');
    where.push("e.status = 'active' and e.accreditation_status = 'approved'");
  }
  if (q.search) { vals.push(`%${likeEscape(q.search)}%`); where.push(`(j.title ilike $${vals.length} or j.description ilike $${vals.length} or e.company_name ilike $${vals.length})`); }
  // ADR-065: exact barangay match on the first comma-part (the client only ever
  // passes a barangay, e.g. 'Guyong' must not match 'Guyong Norte').
  if (q.location) { vals.push(String(q.location)); where.push(`lower(btrim(split_part(j.location, ',', 1))) = lower($${vals.length})`); }
  if (q.field) {
    // ADR-065: exact job-field match. No vocabulary guard here — job_field
    // values live in dynamic reference data, so an unknown value is zero rows.
    vals.push(String(q.field));
    where.push(`j.field = $${vals.length}`);
  }
  if (q.employmentType) {
    if (!EMPLOYMENT_TYPES.includes(q.employmentType)) return err(res, 400, 'BAD_REQUEST', `employmentType must be one of ${EMPLOYMENT_TYPES.join(', ')}`);
    vals.push(q.employmentType); where.push(`j.employment_type = $${vals.length}`);
  }
  if (q.workArrangement) {
    if (!JOB_ARRANGEMENTS.includes(q.workArrangement)) return err(res, 400, 'BAD_REQUEST', `workArrangement must be one of ${JOB_ARRANGEMENTS.join(', ')}`);
    vals.push(q.workArrangement);
    where.push(`j.work_arrangement = $${vals.length}`);
  }
  if (q.experience) {
    if (!EXPERIENCE_BUCKETS.includes(q.experience)) return err(res, 400, 'BAD_REQUEST', `experience must be one of ${EXPERIENCE_BUCKETS.join(', ')}`);
    vals.push(q.experience);
    where.push(experienceBucketSql(`$${vals.length}`));
  }
  const employers = String(q.employer || '').split(',').map((name) => name.trim()).filter(Boolean);
  if (employers.length) {
    const employerConditions = employers.map((name) => {
      vals.push(`%${likeEscape(name)}%`);
      return `e.company_name ilike $${vals.length}`;
    });
    where.push(`(${employerConditions.join(' or ')})`);
  }
  // ADR-065: salaryMin+salaryMax is the client's overlap rule — a posting
  // overlaps the band when its top (or single) figure reaches the low bound and
  // its bottom does not start past the high bound. salaryMin alone keeps the
  // old at-least filter; salaryMax without a numeric min is a client bug.
  if (q.salaryMax != null && q.salaryMax !== '') {
    if (!isNumericParam(q.salaryMin)) return err(res, 400, 'BAD_REQUEST', 'salaryMax requires a numeric salaryMin');
    if (!isNumericParam(q.salaryMax)) return err(res, 400, 'BAD_REQUEST', 'salaryMax must be numeric');
    vals.push(Number(q.salaryMin), Number(q.salaryMax));
    where.push(`(coalesce(j.salary_max, j.salary_min) >= $${vals.length - 1} and j.salary_min <= $${vals.length})`);
  } else if (isNumericParam(q.salaryMin)) {
    vals.push(Number(q.salaryMin), Number(q.salaryMin));
    where.push(`(j.salary_min >= $${vals.length - 1} or j.salary_max >= $${vals.length})`);
  }
  // Skills match runs in SQL (same where clause as the count) so `total` and
  // the page agree; mirrors the old JS haystack: title + description +
  // requirements + tags, any term, case-insensitive substring.
  // B8: a repeated ?skills= key arrives as an ARRAY — String() first so the
  // trim/split cannot throw a TypeError.
  const skills = String(q.skills ?? '');
  if (skills.trim()) {
    const terms = skills.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (terms.length) {
      vals.push(terms.map((t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`)); // escape LIKE wildcards — JS matched them literally
      where.push(`(j.title || ' ' || coalesce(j.description,'') || ' ' || coalesce(j.requirements,'') || ' ' || array_to_string(j.tags,' ')) ilike any($${vals.length}::text[])`);
    }
  }
  const whereSql = `where ${where.join(' and ')}`;
  const total = (await pool.query(
    `select count(*)::int c from job_vacancies j left join employers e on e.id = j.company_id ${whereSql}`, vals)).rows[0].c;
  if (q.ranked === '1') {
    // Same WHERE as the count, bounded pool (no OFFSET): rank the filtered
    // rows by profile, then slice the requested page from that order.
    const { rows: poolRows } = await pool.query(
      `select ${JOB_CARD_COLS}, j.requirements, j.description, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at from job_vacancies j
       left join employers e on e.id = j.company_id
       left join profile_images i on i.owner_id = e.id and i.kind = 'employer-logo'
       ${whereSql}
       order by j.created_at desc, j.id desc limit ${RANK_POOL_CAP}`, vals);
    const [{ rows: [seeker] }, { rows: education }] = await Promise.all([
      pool.query('select skills, field, barangay_district, preferred_position from job_seekers where id = $1', [req.user.id]),
      pool.query('select level, field from education where seeker_id = $1', [req.user.id]),
    ]);
    const { order } = rankPool(poolRows, { ...seeker, education });
    const byId = new Map(poolRows.map((row) => [String(row.id), row]));
    const jobs = order
      .slice((safePage - 1) * safeSize, safePage * safeSize)
      .map((id) => byId.get(String(id)))
      // description/requirements fed the scorer only — never ship the text blobs.
      .map((row) => {
        const job = embed(row);
        delete job.description;
        delete job.requirements;
        return withVisibleRemarks(job, req.user);
      });
    return res.json({ jobs, total, page: safePage, pageSize: safeSize });
  }
  const { rows } = await pool.query(
    `select ${q.fields === 'card' ? JOB_CARD_COLS : 'j.*'}, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at from job_vacancies j
     left join employers e on e.id = j.company_id
     left join profile_images i on i.owner_id = e.id and i.kind = 'employer-logo'
     ${whereSql}
     order by j.${orderCol} ${orderDir}, j.id ${orderDir} limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, safeSize, (safePage - 1) * safeSize]);
  const jobs = rows.map((r) => withVisibleRemarks(embed(r), req.user));
  res.json({ jobs, total, page: safePage, pageSize: safeSize });
}));

// ADR-065: Saved jobs sends its id list here — one bounded query instead of the
// client's load-everything loop. Card rows plus requirements so saved-mode's
// experience filter keeps working on the bounded payload. Public data: no auth,
// same visibility as GET /jobs for anonymous callers.
router.post('/jobs/by-ids', ah(async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids)) return err(res, 400, 'BAD_REQUEST', 'ids must be an array');
  if (ids.length > 500) return err(res, 400, 'BAD_REQUEST', 'ids must contain at most 500 entries');
  if (!ids.every(isUuid)) return err(res, 400, 'BAD_REQUEST', 'ids must be UUIDs');
  const unique = [...new Set(ids)];
  if (!unique.length) return res.json({ jobs: [] });
  const { rows } = await pool.query(
    `select ${JOB_CARD_COLS}, j.requirements, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at from job_vacancies j
     left join employers e on e.id = j.company_id
     left join profile_images i on i.owner_id = e.id and i.kind = 'employer-logo'
     where j.id = any($1::uuid[]) and j.status = 'published'
       and (j.deadline is null or j.deadline >= current_date)
       and e.status = 'active' and e.accreditation_status = 'approved'
     order by j.created_at desc, j.id desc`, [unique]);
  res.json({ jobs: rows.map((r) => withVisibleRemarks(embed(r), null)) });
}));

router.get('/jobs/fee-filter/terms', auth, requireRole('employer', 'super-admin'), ah(async (_req, res) => {
  res.json({ block: FEE_BLOCK_TERMS, hold: FEE_HOLD_TERMS });
}));

router.get('/jobs/:id', optionalAuth, ah(async (req, res) => {
  const job = await loadJob(req.params.id);
  if (!job) return err(res, 404, 'NOT_FOUND', 'Job not found');
  if (!canViewJob(job, req.user)) return err(res, 404, 'NOT_FOUND', 'Job not found');
  res.json(withVisibleRemarks(embed(job), req.user));
}));

// applicant_count replaces the embedded job_applications(count). Same
// { data, total, page, pageSize } envelope as the public list (M1): count +
// SQL LIMIT/OFFSET, default pageSize 25 / max 500 so a long-tenured employer's
// listing is one screen by default and never unbounded.
router.get('/employers/:employerId/jobs', optionalAuth, ah(async (req, res) => {
  if (!isUuid(req.params.employerId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  // ADR-065: card mode is an opt-in column swap — any other value is a typo.
  // Applies to the page query only; default stays full rows for the edit form.
  if (req.query.fields && req.query.fields !== 'card') return err(res, 400, 'BAD_REQUEST', "fields must be 'card'");
  const isOwnerOrAdmin = !!req.user && (req.user.role === 'super-admin' || req.user.id === req.params.employerId);
  const pg = pageParams(res, req.query, 25, 500);
  if (!pg) return;
  const vals = [req.params.employerId];
  let statusSql = '';
  if (isOwnerOrAdmin) {
    if (req.query.status) {
      if (!JOB_STATUSES.includes(req.query.status)) {
        return err(res, 400, 'BAD_REQUEST', `status must be one of ${JOB_STATUSES.join(', ')}`);
      }
      vals.push(req.query.status); statusSql = `and j.status = $${vals.length}`;
    }
    // BH-41: the employer's own search ran over one capped card page and only
    // title/office/location; the owner/admin branch matches the full row —
    // description and requirements included — in the same WHERE as the count.
    if (req.query.search !== undefined && typeof req.query.search !== 'string') {
      return err(res, 400, 'BAD_REQUEST', 'search must be a string');
    }
    const search = (req.query.search || '').trim();
    if (search) {
      vals.push(`%${likeEscape(search)}%`);
      statusSql += ` and (j.title ilike $${vals.length} or j.description ilike $${vals.length}`
        + ` or j.requirements ilike $${vals.length} or j.office ilike $${vals.length} or j.location ilike $${vals.length})`;
    }
  } else {
    // The public employer profile hides expired posts and the listings of a
    // suspended or unaccredited employer (BH-06); owner/admin see all.
    vals.push('published');
    statusSql = `and j.status = $${vals.length} and (j.deadline is null or j.deadline >= current_date)`
      + " and e.status = 'active' and e.accreditation_status = 'approved'";
  }
  // profile_images is unique per (owner, kind), so the join cannot multiply
  // rows and the count below stays exact.
  const base = `from job_vacancies j left join employers e on e.id = j.company_id
      left join profile_images i on i.owner_id = e.id and i.kind = 'employer-logo'
      where j.company_id = $1 ${statusSql}`;
  const total = (await pool.query(`select count(*)::int c ${base}`, vals)).rows[0]?.c ?? 0;
  // Employer card rows carry the PESO moderation feedback JobPosts renders under
  // the title, so the card branch opts into remarks like it does applicant_count —
  // but only for the owner/admin: this route is public (anonymous employer profile
  // requests fields=card), and remarks can name the rejection reason.
  // JOB_CARD_COLS stays remarks-free — public/by-ids lists never render it.
  const pageCols = req.query.fields === 'card'
    ? `${JOB_CARD_COLS}${isOwnerOrAdmin ? ', j.remarks' : ''}`
    : 'j.*';
  const { rows } = await pool.query(
    `select ${pageCols}, e.company_name, e.logo_path, e.accreditation_status, i.updated_at as logo_updated_at,
       (select count(*)::int from job_applications a where a.job_id = j.id) as applicant_count ${base}
      order by j.created_at desc, j.id desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  // Sidebar counts are company-wide: the ?status= filter and pagination bound
  // the list only, so the four numbers never change while paging/filtering.
  const counts = (await pool.query(
    `select count(*)::int total,
       count(*) filter (where status = 'published')::int published,
       count(*) filter (where status = 'closed')::int closed,
       count(*) filter (where status = 'draft')::int draft
     from job_vacancies where company_id = $1`, [req.params.employerId])).rows[0];
  if (req.user) void audit(req.user.id, 'job.list.view', 'job_vacancies', null, { companyId: req.params.employerId });
  res.json({ data: rows.map((r) => withVisibleRemarks(embed(r), req.user)), total, page: pg.page, pageSize: pg.pageSize, counts });
}));

const JOB_COLS = ['title', 'office', 'field', 'skills', 'location', 'employment_type', 'work_arrangement', 'salary_min', 'salary_max',
  'description', 'requirements', 'benefits', 'vacancies', 'deadline', 'instructions', 'tags', 'status', 'remarks'];

// Best-effort seeker matching on publish (skills overlap, same field, or
// location match).
// Exported so the admin review-approve path (admin.js, sibling-owned) can call it too.
// ponytail: naive fan-out, no queue/dedup — proper matcher/queue if publish gets noisy.
// ponytail: defensive anti-burst cap; digest/queue is the real long-term fix.
const DAILY_JOB_NOTIFICATION_CAP = 25;
export async function notifyMatchingSeekers(job) {
  try {
    const skills = Array.isArray(job?.skills) ? job.skills.filter(Boolean).map((s) => String(s).toLowerCase()) : [];
    const field = (job?.field || '').trim();
    const loc = (job?.location || '').trim();
    if (!skills.length && !field && !loc) return;
    const conds = [];
    const vals = [];
    if (skills.length) {
      // Seeker skills written before Task 4 are lowercased; compare both sides
      // case-insensitively so a canonical "MS Excel" still matches "ms excel".
      vals.push(skills);
      conds.push(`exists (select 1 from unnest(skills) sk where lower(sk) = any($${vals.length}::text[]))`);
    }
    if (field) { vals.push(field); conds.push(`field = $${vals.length}`); }
    if (loc) { vals.push(`%${likeEscape(loc)}%`); conds.push(`preferred_location ilike $${vals.length}`); }
    const title = 'New job for you';
    const message = `"${job.title}" matches your profile.`;
    const link = `/job-seeker/jobs/${job.id}`;
    // Bind link first so the same param index is reachable from both the
    // outer select list AND the inner exists subquery — the dedup guard
    // prevents a re-publish/retry from delivering two "New job for you"
    // rows to the same seeker for the same job link.
    vals.push(link);
    const linkParam = `$${vals.length}`;
    // One multi-row insert (same fan-out shape as admin.js system-broadcast)
    // instead of a per-seeker INSERT loop. Matching SQL + limit 100 unchanged.
    // DAILY_JOB_NOTIFICATION_CAP is a named constant interpolated as a number
    // (safe — it's a literal, never a user value) so a single seeker can't
    // drown in job alerts on a burst publish.
    await pool.query(
      `insert into notifications (user_id, type, title, message, link)
       select id, 'job', $${vals.length + 1}, $${vals.length + 2}, ${linkParam}
       from (select id from job_seekers
             where status = 'active' and (${conds.join(' or ')})
               and not exists (select 1 from notifications n
                               where n.user_id = job_seekers.id and n.link = ${linkParam})
               and (select count(*) from notifications n2
                    where n2.user_id = job_seekers.id and n2.type = 'job'
                      and n2.created_at >= date_trunc('day', now())) < ${DAILY_JOB_NOTIFICATION_CAP}
             limit 100) m`,
      [...vals, title, message]);
  } catch (e) {
    // ponytail: publish succeeds even when matching/notify fails. Log it (never
    // the query/params) so the failure is visible instead of silent.
    logger.error('job_notify_failed', { jobId: job?.id, message: e?.message });
  }
}

// Single-transaction job + history write shared by PATCH and POST /:id/status.
export async function writeStatus(client, jobId, status, remarks, changedBy) {
  const stamps = { published: 'published_at', closed: 'closed_at', archived: 'archived_at' };
  await client.query(
    `update job_vacancies set status = $2, remarks = $3, updated_at = now()${stamps[status] ? `, ${stamps[status]} = now()` : ''} where id = $1`,
    [jobId, status, remarks]);
  await client.query(
    'insert into job_status_history (job_id, status, remarks, changed_by) values ($1,$2,$3,$4)',
    [jobId, status, remarks, changedBy]);
}

// ADR-022 keeps "must be accredited before posting" but enforced it only in the
// JobPosts client guard. A UI check is not enforcement at the trust boundary —
// any employer could POST directly and harvest applicant data. Same rule, now
// also enforced here. Non-approved employers may still save drafts.
async function employerMayPublish(companyId) {
  const { rows } = await pool.query(
    'select accreditation_status from employers where id = $1', [companyId]);
  return rows[0]?.accreditation_status === 'approved';
}

// Returns true when the caller may move/create a job in `published`.
// Sends the 403 and returns false otherwise.
async function canPublish(req, res, companyId) {
  if (req.user?.role === 'super-admin') return true;
  if (await employerMayPublish(companyId)) return true;
  err(res, 403, 'FORBIDDEN',
    'Your company must be accredited by PESO before it can publish job posts. Save this as a draft and submit your accreditation documents.');
  return false;
}

router.post('/jobs', auth, requireRole('employer'), ah(async (req, res) => {
  const b = req.body || {};
  if (!b.title) return err(res, 400, 'BAD_REQUEST', 'title is required');
  // Controlled vocabularies (field/skill): 400 on a value the admin list lacks,
  // stored in the canonical casing. Absent keys are left out entirely.
  const vocabulary = await validateJobVocabulary(b);
  if (!vocabulary.ok) return err(res, 400, 'BAD_REQUEST', vocabulary.message);
  if (b.work_arrangement !== undefined && !JOB_ARRANGEMENTS.includes(b.work_arrangement)) {
    return err(res, 400, 'BAD_REQUEST', `work_arrangement must be one of ${JOB_ARRANGEMENTS.join(', ')}`);
  }
  // Nullable column: null/empty stay allowed, a non-canonical value is a 400.
  if (b.employment_type != null && b.employment_type !== '' && !EMPLOYMENT_TYPES.includes(b.employment_type)) {
    return err(res, 400, 'BAD_REQUEST', `employment_type must be one of ${EMPLOYMENT_TYPES.join(', ')}`);
  }
  if (!isValidJobLocation(b.location)) {
    return err(res, 400, 'BAD_REQUEST', `location must be one of ${JOB_LOCATIONS.join(', ')}`);
  }
  if (b.vacancies !== undefined && b.vacancies !== null && b.vacancies !== '' &&
      (!Number.isInteger(Number(b.vacancies)) || Number(b.vacancies) <= 0)) {
    return err(res, 400, 'BAD_REQUEST', 'vacancies must be a positive integer');
  }
  if (b.salary_min != null && b.salary_min !== '' && b.salary_max != null && b.salary_max !== '' &&
      Number(b.salary_min) > Number(b.salary_max)) {
    return err(res, 400, 'BAD_REQUEST', 'salary_min must be <= salary_max');
  }
  // F-11: numeric columns — "abc" would reach Postgres and 22P02 into a 500.
  for (const k of ['salary_min', 'salary_max']) {
    if (b[k] != null && b[k] !== '' && !Number.isFinite(Number(b[k]))) {
      return err(res, 400, 'BAD_REQUEST', `${k} must be a number`);
    }
  }
  if (b.deadline != null && b.deadline !== '' && isNaN(Date.parse(b.deadline))) {
    return err(res, 400, 'BAD_REQUEST', 'deadline must be a valid date');
  }
  if (b.status !== undefined && b.status !== null && b.status !== '' && !['draft', 'published'].includes(b.status)) {
    return err(res, 400, 'BAD_REQUEST', 'status must be draft or published');
  }
  const cols = ['company_id'];
  const vals = [req.user.id];
  for (const c of JOB_COLS) {
    if (c === 'status') continue; // client status ignored except draft — see below
    // BH-11: remarks is PESO moderation feedback, never employer-writable. This
    // route is employer-only; admins write remarks through admin-jobs.js.
    if (c === 'remarks') continue;
    if (c === 'field' || c === 'skills') {
      if (vocabulary.values[c] !== undefined) { cols.push(c); vals.push(vocabulary.values[c]); }
      continue;
    }
    if (b[c] !== undefined) { cols.push(c); vals.push(c === 'tags' ? normalizeTags(b[c]) : (b[c] === '' ? null : b[c])); }
  }
  // Fee filter (ADR-047): scan before any write.
  const scan = scanJob(b);
  if (scan.severity === 'blocked') {
    return err(res, 422, 'FEE_POLICY_BLOCKED',
      `Job post blocked by PESO fee policy: ${scan.matchedTerms.join(', ')}`);
  }
  const status = b.status === 'draft' ? 'draft' : 'published';
  if (status === 'published' && !(await canPublish(req, res, req.user.id))) return;
  const held = scan.severity === 'held';
  const finalStatus = held && status === 'published' ? 'pending' : status;
  if (finalStatus === 'published') {
    const message = deadlineFloorError(b.deadline);
    if (message) return err(res, 400, 'BAD_REQUEST', message);
  }
  cols.push('status'); vals.push(finalStatus);
  let jobId;
  await withTransaction(async (client) => {
    const { rows } = await client.query(
      `insert into job_vacancies (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')}) returning id`, vals);
    jobId = rows[0].id;
    await writeStatus(client, jobId, finalStatus, null, req.user.id);
    if (held) {
      await client.query(
        'insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity) values ($1,$2,$3,$4)',
        [jobId, scan.matchedTerms, scan.sourceFields, 'held']);
    }
  });
  const job = await loadJob(jobId);
  void audit(req.user.id, 'job.create', 'job_vacancies', job.id);
  if (finalStatus === 'published') {
    void notifyAdmins({ type: 'job', title: 'Job published',
      message: `"${job.title}" is now live on the job board.`, link: '/super-admin/job-posts' });
    void notifyMatchingSeekers(job);
  } else if (held) {
    void notifyAdmins({ type: 'job', title: 'Job held for fee review',
      message: `"${job.title}" mentions fees/payments and needs PESO clearance.`, link: '/super-admin/job-posts' });
    void notifyUser(req.user.id, { type: 'job', title: 'Submitted for PESO review',
      message: `Your post "${job.title}" mentions fees/payments and needs PESO clearance before it goes live.`, link: '/employer/job-posts' });
  }
  res.status(201).json(embed(job));
}));

router.patch('/jobs/:id', auth, ah(async (req, res) => {
  const job = await ownOrAdmin(req, res, await loadJob(req.params.id));
  if (!job) return;
  const vocabulary = await validateJobVocabulary(req.body || {});
  if (!vocabulary.ok) return err(res, 400, 'BAD_REQUEST', vocabulary.message);
  const patch = {};
  for (const c of JOB_COLS) {
    if (c === 'field' || c === 'skills') continue;
    // BH-11: remarks is PESO's moderation feedback — admin-only. ownOrAdmin
    // still admits a super-admin here, so keep their write; an employer's
    // remarks is ignored and the status branch below falls back to job.remarks.
    if (c === 'remarks' && req.user.role !== 'super-admin') continue;
    if (req.body?.[c] !== undefined) patch[c] = c === 'tags' ? normalizeTags(req.body[c]) : (req.body[c] === '' && c !== 'title' ? null : req.body[c]);
  }
  Object.assign(patch, vocabulary.values);
  if (patch.work_arrangement !== undefined && !JOB_ARRANGEMENTS.includes(patch.work_arrangement)) {
    return err(res, 400, 'BAD_REQUEST', `work_arrangement must be one of ${JOB_ARRANGEMENTS.join(', ')}`);
  }
  if (patch.employment_type != null && !EMPLOYMENT_TYPES.includes(patch.employment_type)) {
    return err(res, 400, 'BAD_REQUEST', `employment_type must be one of ${EMPLOYMENT_TYPES.join(', ')}`);
  }
  if (patch.location !== undefined && !isValidJobLocation(patch.location)) {
    return err(res, 400, 'BAD_REQUEST', `location must be one of ${JOB_LOCATIONS.join(', ')}`);
  }
  if (patch.vacancies !== undefined && (patch.vacancies === null || !Number.isInteger(Number(patch.vacancies)) || Number(patch.vacancies) <= 0)) {
    return err(res, 400, 'BAD_REQUEST', 'vacancies must be a positive integer');
  }
  if ((patch.salary_min !== undefined || patch.salary_max !== undefined)) {
    // F-11: same guard as POST — compare only after both are finite numbers.
    for (const k of ['salary_min', 'salary_max']) {
      if (patch[k] != null && !Number.isFinite(Number(patch[k]))) {
        return err(res, 400, 'BAD_REQUEST', `${k} must be a number`);
      }
    }
    const mn = patch.salary_min !== undefined ? patch.salary_min : job.salary_min;
    const mx = patch.salary_max !== undefined ? patch.salary_max : job.salary_max;
    if (mn != null && mn !== '' && mx != null && mx !== '' && Number(mn) > Number(mx)) {
      return err(res, 400, 'BAD_REQUEST', 'salary_min must be <= salary_max');
    }
  }
  if (patch.deadline !== undefined && patch.deadline !== null && patch.deadline !== '' && isNaN(Date.parse(patch.deadline))) {
    return err(res, 400, 'BAD_REQUEST', 'deadline must be a valid date');
  }
  if (!Object.keys(patch).length) {
    // BH-11: an employer remarks-only PATCH is a silent no-op (the field is
    // ignored like any other unwritable one), not a "Nothing to update" 400.
    if (req.user.role !== 'super-admin' && req.body?.remarks !== undefined) return res.json(embed(job));
    return err(res, 400, 'BAD_REQUEST', 'Nothing to update');
  }
  const merged = { ...job, ...patch };
  const scan = scanJob(merged);
  if (scan.severity === 'blocked') {
    return err(res, 422, 'FEE_POLICY_BLOCKED',
      `Job post blocked by PESO fee policy: ${scan.matchedTerms.join(', ')}`);
  }
  const held = scan.severity === 'held';

  if (patch.status !== undefined) {
    const allowed = jobStatusesFor(req.user);
    if (!allowed.includes(patch.status)) return err(res, 400, 'BAD_REQUEST', `status must be one of ${allowed.join(', ')}`);
    if (patch.status === 'published' && !(await canPublish(req, res, req.user.id))) return;
    const { status: requestedStatus, ...rest } = patch;
    const remarks = patch.remarks !== undefined ? patch.remarks : job.remarks;
    const restKeys = Object.keys(rest).filter((k) => k !== 'remarks');

    // held + publish attempt -> force pending
    if (held && requestedStatus === 'published') {
      const finalStatus = 'pending';
      await withTransaction(async (client) => {
        if (restKeys.length) {
          await client.query(
            `update job_vacancies set ${restKeys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
            [job.id, ...restKeys.map((k) => rest[k])]);
        }
        await writeStatus(client, job.id, finalStatus, remarks, req.user.id);
        await client.query(
          `insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity)
           values ($1,$2,$3,'held')
           on conflict (job_id) where resolved is null do nothing`,
          [job.id, scan.matchedTerms, scan.sourceFields]);
      });
      void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
      const patched = await loadJob(job.id);
      void notifyAdmins({ type: 'job', title: 'Job held for fee review',
        message: `"${patched.title}" mentions fees/payments and needs PESO clearance.`, link: '/super-admin/job-posts' });
      void notifyUser(req.user.id, { type: 'job', title: 'Submitted for PESO review',
        message: `Your post "${patched.title}" mentions fees/payments and needs PESO clearance before it goes live.`, link: '/employer/job-posts' });
      return res.json(embed(patched));
    }

    if (requestedStatus === 'published') {
      const message = deadlineFloorError(patch.deadline !== undefined ? patch.deadline : job.deadline);
      if (message) return err(res, 400, 'BAD_REQUEST', message);
    }

    await withTransaction(async (client) => {
      if (restKeys.length) {
        await client.query(
          `update job_vacancies set ${restKeys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
          [job.id, ...restKeys.map((k) => rest[k])]);
      }
      await writeStatus(client, job.id, requestedStatus, remarks, req.user.id);
      if (held) {
        await client.query(
          `insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity)
           values ($1,$2,$3,'held')
           on conflict (job_id) where resolved is null do nothing`,
          [job.id, scan.matchedTerms, scan.sourceFields]);
      }
    });
    void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
    const patched = await loadJob(job.id);
    if (requestedStatus === 'published') void notifyMatchingSeekers(patched);
    return res.json(embed(patched));
  }

  // content-only patch
  const keys = Object.keys(patch);
  if (held && job.status === 'published') {
    // force pending
    await withTransaction(async (client) => {
      await client.query(
        `update job_vacancies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
        [job.id, ...keys.map((k) => patch[k])]);
      await writeStatus(client, job.id, 'pending', job.remarks, req.user.id);
      await client.query(
        `insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity)
         values ($1,$2,$3,'held')
         on conflict (job_id) where resolved is null do nothing`,
        [job.id, scan.matchedTerms, scan.sourceFields]);
    });
    void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
    const patched = await loadJob(job.id);
    void notifyAdmins({ type: 'job', title: 'Job held for fee review',
      message: `"${patched.title}" mentions fees/payments and needs PESO clearance.`, link: '/super-admin/job-posts' });
    void notifyUser(req.user.id, { type: 'job', title: 'Submitted for PESO review',
      message: `Your post "${patched.title}" mentions fees/payments and needs PESO clearance before it goes live.`, link: '/employer/job-posts' });
    return res.json(embed(patched));
  }

  if (job.status === 'pending') {
    if (!held) {
      // clean -> flip to draft + resolve open flags
      await withTransaction(async (client) => {
        await client.query(
          `update job_vacancies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
          [job.id, ...keys.map((k) => patch[k])]);
        await writeStatus(client, job.id, 'draft', job.remarks, req.user.id);
        await client.query('update job_prohibited_flags set resolved = $2, resolved_by = $3, resolved_at = now() where job_id = $1 and resolved is null', [job.id, 'cleared', req.user.id]);
      });
      void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
      return res.json(embed(await loadJob(job.id)));
    }
    // still matching -> keep pending, update content, leave flag open, upsert
    await withTransaction(async (client) => {
      await client.query(
        `update job_vacancies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
        [job.id, ...keys.map((k) => patch[k])]);
      await client.query(
        `insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity)
         values ($1,$2,$3,'held')
         on conflict (job_id) where resolved is null do nothing`,
        [job.id, scan.matchedTerms, scan.sourceFields]);
    });
    void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
    return res.json(embed(await loadJob(job.id)));
  }

  if (held && job.status === 'draft') {
    await withTransaction(async (client) => {
      await client.query(
        `update job_vacancies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
        [job.id, ...keys.map((k) => patch[k])]);
      await client.query(
        `insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity)
         values ($1,$2,$3,'held')
         on conflict (job_id) where resolved is null do nothing`,
        [job.id, scan.matchedTerms, scan.sourceFields]);
    });
    void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
    return res.json(embed(await loadJob(job.id)));
  }

  // none otherwise -> normal path
  await pool.query(
    `update job_vacancies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
    [job.id, ...keys.map((k) => patch[k])]);
  void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
  res.json(embed(await loadJob(job.id)));
}));

router.post('/jobs/:id/duplicate', auth, ah(async (req, res) => {
  const job = await ownOrAdmin(req, res, await loadJob(req.params.id));
  if (!job) return;
  const { rows: openFlags } = await pool.query(
    'select 1 from job_prohibited_flags where job_id = $1 and resolved is null limit 1', [job.id]);
  if (openFlags.length) {
    return err(res, 422, 'FEE_POLICY_BLOCKED', 'This job post is held for PESO review and cannot be duplicated.');
  }
  const strip = new Set(['id', 'created_at', 'updated_at', 'published_at', 'closed_at', 'archived_at', 'status', 'remarks', 'company_name', 'logo_path', 'logo_updated_at', 'employer_status', 'accreditation_status']);
  const rest = Object.fromEntries(Object.entries(job).filter(([k, v]) => !strip.has(k) && v !== undefined));
  rest.title = `${job.title} (Copy)`;
  rest.status = 'draft';
  rest.deadline = null;
  const cols = Object.keys(rest);
  const vals = cols.map((k) => (k === 'tags' ? normalizeTags(rest[k]) : rest[k]));
  let copyId;
  await withTransaction(async (client) => {
    const { rows } = await client.query(
      `insert into job_vacancies (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')}) returning *`,
      vals);
    copyId = rows[0].id;
    await client.query(
      'insert into job_status_history (job_id, status, remarks, changed_by) values ($1,$2,$3,$4)',
      [copyId, 'draft', null, req.user.id]);
  });
  const copy = await loadJob(copyId);
  void audit(req.user.id, 'job.create', 'job_vacancies', copy.id);
  res.status(201).json(embed(copy));
}));

// Writes job + job_status_history in the SAME transaction (fixes two-write drift).
router.post('/jobs/:id/status', auth, ah(async (req, res) => {
  const job = await ownOrAdmin(req, res, await loadJob(req.params.id));
  if (!job) return;
  const { status, remarks } = req.body || {};
  // BH-11: PESO moderation remarks are admin-owned; an employer's body can
  // never replace the stored feedback on a status change.
  const effectiveRemarks = req.user.role === 'super-admin' ? (remarks ?? job.remarks) : job.remarks;
  const allowed = jobStatusesFor(req.user);
  if (!allowed.includes(status)) return err(res, 400, 'BAD_REQUEST', `status must be one of ${allowed.join(', ')}`);
  const scan = scanJob(job);
  if (scan.severity === 'blocked') {
    return err(res, 422, 'FEE_POLICY_BLOCKED',
      `Job post blocked by PESO fee policy: ${scan.matchedTerms.join(', ')}`);
  }
  const held = scan.severity === 'held';
  if (status === 'published' && held) {
    if (!(await canPublish(req, res, req.user.id))) return;
    await withTransaction(async (client) => {
      await writeStatus(client, job.id, 'pending', effectiveRemarks, req.user.id);
      await client.query(
        `insert into job_prohibited_flags (job_id, matched_terms, source_fields, severity)
         values ($1,$2,$3,'held')
         on conflict (job_id) where resolved is null do nothing`,
        [job.id, scan.matchedTerms, scan.sourceFields]);
    });
    void audit(req.user.id, `job.status.pending`, 'job_vacancies', job.id);
    const fresh = await loadJob(job.id);
    void notifyAdmins({ type: 'job', title: 'Job held for fee review',
      message: `"${fresh.title}" mentions fees/payments and needs PESO clearance.`, link: '/super-admin/job-posts' });
    void notifyUser(req.user.id, { type: 'job', title: 'Submitted for PESO review',
      message: `Your post "${fresh.title}" mentions fees/payments and needs PESO clearance before it goes live.`, link: '/employer/job-posts' });
    return res.json(embed(fresh));
  }
  if (status === 'published' && !(await canPublish(req, res, req.user.id))) return;
  if (status === 'published') {
    const message = deadlineFloorError(job.deadline);
    if (message) return err(res, 400, 'BAD_REQUEST', message);
  }
  await withTransaction(async (client) => {
    await writeStatus(client, job.id, status, effectiveRemarks, req.user.id);
  });
  void audit(req.user.id, `job.status.${status}`, 'job_vacancies', job.id);
  const fresh = await loadJob(job.id);
  if (status === 'published') {
    void notifyAdmins({ type: 'job', title: 'Job published',
      message: `"${fresh.title}" is now live on the job board.`, link: '/super-admin/job-posts' });
    void notifyMatchingSeekers(fresh);
  }
  res.json(embed(fresh));
}));

// ADR-013: unconditional hard delete. Cascades to job_status_history and
// job_applications (→ application_status_history, employment_history).
// ponytail: destructive by design; the client confirms the application
// count with the employer before calling this.
router.delete('/jobs/:id', auth, ah(async (req, res) => {
  const job = await ownOrAdmin(req, res, await loadJob(req.params.id));
  if (!job) return;
  const { rows } = await pool.query('select count(*)::int c from job_applications where job_id = $1', [job.id]);
  await pool.query('delete from job_vacancies where id = $1', [job.id]);
  void audit(req.user.id, 'job.delete', 'job_vacancies', job.id, { applications: rows[0].c });
  res.json({ deleted: true, applications: rows[0].c });
}));

router.get('/jobs/:id/history', auth, ah(async (req, res) => {
  const job = await ownOrAdmin(req, res, await loadJob(req.params.id));
  if (!job) return;
  const { rows } = await pool.query(
    'select * from job_status_history where job_id = $1 order by changed_at desc', [job.id]);
  res.json(rows);
}));

export default router;
