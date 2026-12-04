import { Router } from 'express';
import { pool } from '../db.js';
import { auth, requireRole } from '../auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { ah, err, audit, notifyUser, isUuid, pageParams, validDay, withTransaction, normalizeTags } from '../util.js';
import { notifyMatchingSeekers, deadlineFloorError, EMPLOYMENT_TYPES, JOB_CARD_COLS, JOB_LOCATIONS, isValidJobLocation } from './jobs.js';
import { likeFilter } from './admin-shared.js';
import { validateJobVocabulary } from '../vocabulary.js';

const router = Router();
const admin = [auth, requireRole('super-admin'), requirePermission('jobs.manage')];

router.get('/admin/jobs', ...admin, ah(async (req, res) => {
  const pg = pageParams(res, req.query, 25, 500);
  if (!pg) return;
  const vals = [];
  if (req.query.status && !ADMIN_JOB_STATUSES.includes(req.query.status)) {
    return err(res, 400, 'BAD_REQUEST', `status must be one of ${ADMIN_JOB_STATUSES.join(', ')}`);
  }
  if (req.query.company_id && !isUuid(req.query.company_id)) {
    return err(res, 400, 'BAD_REQUEST', 'company_id must be a valid UUID');
  }
  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return err(res, 400, 'BAD_REQUEST', 'search must be a string');
  }
  const search = (req.query.search || '').trim();
  const conds = [];
  if (req.query.status) conds.push(`j.status = $${vals.push(req.query.status)}`);
  if (req.query.company_id) conds.push(`j.company_id = $${vals.push(req.query.company_id)}`);
  // BH-40/BH-41: the ledger's search ran over one capped client page; it now
  // matches the job title and the employer's name in the same WHERE as the count.
  if (search) {
    vals.push(likeFilter(search));
    conds.push(`(j.title ilike $${vals.length} or e.company_name ilike $${vals.length})`);
  }
  const base = `from job_vacancies j left join employers e on e.id = j.company_id${conds.length ? ` where ${conds.join(' and ')}` : ''}`;
  const total = (await pool.query(`select count(*)::int c ${base}`, vals)).rows[0].c;
  // ADR-065: ledger rows are card-slim (JobPosts renders cards only); the
  // review dialog fetches the full row via GET /jobs/:id on open.
  const { rows } = await pool.query(
    `select ${JOB_CARD_COLS}, json_build_object('id', e.id, 'company_name', e.company_name, 'accreditation_status', e.accreditation_status) as employers ${base}
     order by j.created_at desc, j.id desc limit $${vals.length + 1} offset $${vals.length + 2}`,
    [...vals, pg.pageSize, (pg.page - 1) * pg.pageSize]);
  res.json({ data: rows, total, page: pg.page, pageSize: pg.pageSize });
}));

// Same JOB_COLS allowlist as employer PATCH /jobs/:id in jobs.js
// (replicated so all edits stay in this file); status goes through the same
// single-transaction job + history write as jobs.js writeStatus.
const ADMIN_JOB_COLS = ['title', 'office', 'field', 'skills', 'location', 'employment_type', 'work_arrangement', 'salary_min', 'salary_max',
  'description', 'requirements', 'benefits', 'vacancies', 'deadline', 'instructions', 'tags', 'status', 'remarks'];
const ADMIN_JOB_STATUSES = ['draft', 'pending', 'approved', 'rejected', 'published', 'closed', 'archived'];
const ADMIN_JOB_ARRANGEMENTS = ['On-site', 'Remote / Work from home', 'Hybrid'];

async function adminWriteStatus(client, jobId, status, remarks, changedBy) {
  const stamps = { published: 'published_at', closed: 'closed_at', archived: 'archived_at' };
  await client.query(
    `update job_vacancies set status = $2, remarks = $3, updated_at = now()${stamps[status] ? `, ${stamps[status]} = now()` : ''} where id = $1`,
    [jobId, status, remarks]);
  await client.query(
    'insert into job_status_history (job_id, status, remarks, changed_by) values ($1,$2,$3,$4)',
    [jobId, status, remarks, changedBy]);
}

// BH-35: both ways an admin enters `published` (generic PATCH and POST
// /publish) run the same preflight, so the review dialog cannot skip the
// invariants the UI copy promises. `deadlineFloorError` is jobs.js's rule.
async function employerApproved(companyId) {
  const { rows } = await pool.query(
    'select accreditation_status from employers where id = $1', [companyId]);
  return rows[0]?.accreditation_status === 'approved';
}

async function publishPreflight(job) {
  const message = deadlineFloorError(job.deadline);
  if (message) return { status: 400, code: 'BAD_REQUEST', message };
  if (!(await employerApproved(job.company_id))) {
    return { status: 409, code: 'CONFLICT', message: 'Employer must be accredited before this post can be published' };
  }
  return null;
}

router.patch('/admin/jobs/:id', ...admin, ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Job not found');
  const { rows: jrows } = await pool.query('select * from job_vacancies where id = $1', [req.params.id]);
  if (!jrows[0]) return err(res, 404, 'NOT_FOUND', 'Job not found');
  const job = jrows[0];
  const vocabulary = await validateJobVocabulary(req.body || {});
  if (!vocabulary.ok) return err(res, 400, 'BAD_REQUEST', vocabulary.message);
  const patch = {};
  for (const c of ADMIN_JOB_COLS) {
    if (c === 'field' || c === 'skills') continue;
    if (req.body?.[c] !== undefined) patch[c] = c === 'tags' ? normalizeTags(req.body[c]) : (req.body[c] === '' && c !== 'title' ? null : req.body[c]);
  }
  Object.assign(patch, vocabulary.values);
  if (patch.status !== undefined && !ADMIN_JOB_STATUSES.includes(patch.status)) {
    return err(res, 400, 'BAD_REQUEST', `status must be one of ${ADMIN_JOB_STATUSES.join(', ')}`);
  }
  if (patch.work_arrangement !== undefined && !ADMIN_JOB_ARRANGEMENTS.includes(patch.work_arrangement)) {
    return err(res, 400, 'BAD_REQUEST', `work_arrangement must be one of ${ADMIN_JOB_ARRANGEMENTS.join(', ')}`);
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
    // BH-22: the employer PATCH's numeric guard (jobs.js). Without it "abc"
    // reached the numeric column and raised 22P02 -> 500.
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
  if (patch.deadline !== undefined && patch.deadline !== null && patch.deadline !== '' && !validDay(patch.deadline)) {
    return err(res, 400, 'BAD_REQUEST', 'deadline must be a valid date');
  }
  if (!Object.keys(patch).length) return err(res, 400, 'BAD_REQUEST', 'Nothing to update');
  if (patch.status === 'published') {
    const rule = await publishPreflight({ ...job, deadline: patch.deadline !== undefined ? patch.deadline : job.deadline });
    if (rule) return err(res, rule.status, rule.code, rule.message);
  }
  await withTransaction(async (client) => {
    if (patch.status !== undefined) {
      const { status, ...rest } = patch;
      const restKeys = Object.keys(rest).filter((k) => k !== 'remarks');
      if (restKeys.length) {
        await client.query(
          `update job_vacancies set ${restKeys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
          [job.id, ...restKeys.map((k) => rest[k])]);
      }
      await adminWriteStatus(client, job.id, status, patch.remarks !== undefined ? patch.remarks : job.remarks, req.user.id);
      if (status === 'published') {
        await client.query(
          'update job_prohibited_flags set resolved = $2, resolved_by = $3, resolved_at = now() where job_id = $1 and resolved is null',
          [job.id, 'cleared', req.user.id]);
      }
    } else {
      const keys = Object.keys(patch);
      await client.query(
        `update job_vacancies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
        [job.id, ...keys.map((k) => patch[k])]);
    }
  });
  void audit(req.user.id, 'job.update', 'job_vacancies', job.id);
  const { rows } = await pool.query('select * from job_vacancies where id = $1', [job.id]);
  if (patch.status === 'published') {
    void notifyUser(job.company_id, { type: 'job', title: 'Job published', message: `"${job.title}" is now live on the job board.`, link: '/employer/job-posts' });
  }
  // Review-approve (admin PATCH) → same seeker fan-out as the publish endpoint.
  if (patch.status === 'approved' || patch.status === 'published') void notifyMatchingSeekers(rows[0]);
  res.json(rows[0]);
}));

// Thin adminWriteStatus wrappers: publish → published (+published_at),
// unpublish → draft, each with history row + company notify.
const adminJobPublish = (status, title) => ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Job not found');
  const { rows: jrows } = await pool.query('select * from job_vacancies where id = $1', [req.params.id]);
  if (!jrows[0]) return err(res, 404, 'NOT_FOUND', 'Job not found');
  const job = jrows[0];
  if (status === 'published') {
    const rule = await publishPreflight(job);
    if (rule) return err(res, rule.status, rule.code, rule.message);
  }
  await withTransaction(async (client) => {
    await adminWriteStatus(client, job.id, status, job.remarks, req.user.id);
    if (status === 'published') {
      await client.query(
        'update job_prohibited_flags set resolved = $2, resolved_by = $3, resolved_at = now() where job_id = $1 and resolved is null',
        [job.id, 'cleared', req.user.id]);
    }
  });
  void audit(req.user.id, `job.${status === 'published' ? 'publish' : 'unpublish'}`, 'job_vacancies', job.id);
  void notifyUser(job.company_id, { type: 'job', title, message: `"${job.title}" ${status === 'published' ? 'is now live on the job board.' : 'was unpublished by PESO.'}`, link: '/employer/job-posts' });
  const { rows } = await pool.query('select * from job_vacancies where id = $1', [job.id]);
  if (status === 'published') void notifyMatchingSeekers(rows[0]);
  res.json(rows[0]);
});
router.post('/admin/jobs/:id/publish', ...admin, adminJobPublish('published', 'Job published'));
router.post('/admin/jobs/:id/unpublish', ...admin, adminJobPublish('draft', 'Job unpublished'));

export default router;
