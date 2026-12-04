import { Router } from 'express';
import { pool } from '../db.js';
import { auth, requireRole } from '../auth.js';
import { ah, err, audit, notifyUser, isUuid, validDay, withTransaction } from '../util.js';

const router = Router();
const SEEKER_COLS = 'id, full_name, email, phone, barangay_district, skills, employment_status, preferred_position, preferred_location';

// Single-query embeds (no PostgREST ambiguous-FK problem server-side).
// ADR-066: the current resume rides along only on the seekerJoin variants
// (employer/admin views), so GET /applications/mine stays lean.
// BH-02/D1: employer_notes is internal to the employer/admin, so the seeker
// projection names its columns instead of a.* and can never leak the note.
const SEEKER_APP_COLS = 'a.id, a.job_id, a.seeker_id, a.status, a.applied_at, a.updated_at, a.interview_at, a.interview_instructions';
const appSelect = (seekerJoin, withHistory = false) => `select ${seekerJoin ? 'a.*' : SEEKER_APP_COLS},
  json_build_object('id', j.id, 'title', j.title, 'location', j.location,
    'employment_type', j.employment_type, 'company_id', j.company_id,
    'employers', json_build_object('id', e.id, 'company_name', e.company_name)) as job${seekerJoin ? `,
  json_build_object(${SEEKER_COLS.split(', ').map((c) => `'${c.trim()}', s.${c.trim()}`).join(', ')}) as seeker,
  (select json_build_object('id', r.id, 'file_name', r.file_name, 'file_path', r.file_path, 'uploaded_at', r.uploaded_at)
     from resumes r where r.seeker_id = a.seeker_id limit 1) as resume` : ''}${withHistory ? `,
  (select coalesce(json_agg(json_build_object('status', h.status, 'changed_at', h.changed_at) order by h.changed_at), '[]'::json)
   from application_status_history h where h.application_id = a.id) as history` : ''}
from job_applications a
join job_vacancies j on j.id = a.job_id
join employers e on e.id = j.company_id
${seekerJoin ? 'join job_seekers s on s.id = a.seeker_id' : ''}`;

async function loadApp(id, withSeeker = true) {
  if (!isUuid(id)) return null; // S1: 404, not a 22P02 500
  const { rows } = await pool.query(`${appSelect(withSeeker)} where a.id = $1`, [id]);
  return rows[0] || null;
}

async function loadJob(id) {
  if (!isUuid(id)) return null; // S1: 404, not a 22P02 500
  const { rows } = await pool.query('select * from job_vacancies where id = $1', [id]);
  return rows[0] || null;
}

// Owner employer of the job, or admin.
const ownOrAdmin = async (req, res, app) => {
  if (!app) { err(res, 404, 'NOT_FOUND', 'Application not found'); return null; }
  if (req.user.role === 'super-admin') return app;
  const job = await loadJob(app.job_id);
  if (!job || job.company_id !== req.user.id) { err(res, 403, 'FORBIDDEN', 'Not your job posting'); return null; }
  return app;
};

router.post('/applications', auth, requireRole('job-seeker'), ah(async (req, res) => {
  const { job_id } = req.body || {};
  if (!job_id) return err(res, 400, 'BAD_REQUEST', 'job_id is required');
  const job = await loadJob(job_id);
  if (!job) return err(res, 404, 'NOT_FOUND', 'Job not found');
  if (job.status !== 'published') return err(res, 400, 'BAD_REQUEST', 'This job is not accepting applications');
  let row;
  try {
    // B3: the deadline is enforced at the trust boundary, inside the SAME
    // statement as the insert ( INSERT … SELECT … WHERE EXISTS ) so a job
    // closed or expired between the load above and the write cannot slip an
    // application through — no check-then-act TOCTOU. current_date in SQL
    // avoids the JS-vs-Postgres timezone question on a DATE column.
    // BH-06: the same EXISTS also requires an active, PESO-accredited employer,
    // so a suspended/revoked company's post cannot collect applicant PII even
    // though the job row is still 'published'.
    const r = await pool.query(
      `insert into job_applications (job_id, seeker_id)
       select $1, $2
        where exists (
          select 1 from job_vacancies
           where id = $1 and status = 'published'
             and (deadline is null or deadline >= current_date)
             and exists (select 1 from employers e2 where e2.id = job_vacancies.company_id and e2.status = 'active' and e2.accreditation_status = 'approved'))
       returning id, job_id, seeker_id, status, applied_at, updated_at`,
      [job_id, req.user.id]);
    row = r.rows[0];
    // The row guard cannot tell which clause failed, so name both possibilities.
    if (!row) return err(res, 400, 'BAD_REQUEST', 'This job is not accepting applications: the deadline has passed or the employer is not accredited.');
  } catch (e) {
    if (e.code === '23505') return err(res, 409, 'CONFLICT', 'You have already applied to this job.');
    throw e;
  }
  void audit(req.user.id, 'application.create', 'job_applications', row.id);
  // ADR-060: no applicant name in a third party's notification — the employer
  // opens the applicant list for identity.
  void notifyUser(job.company_id, { type: 'application', title: 'New applicant',
    message: `A new applicant applied for ${job.title}.`, link: '/employer/applicants',
    email: { kind: 'new_application', jobTitle: job.title } });
  res.status(201).json(row);
}));

router.get('/applications/mine', auth, requireRole('job-seeker'), ah(async (req, res) => {
  const { rows } = await pool.query(
    `${appSelect(false, true)} where a.seeker_id = $1 order by a.applied_at desc`, [req.user.id]);
  res.json(rows);
}));

router.get('/applications/job/:jobId', auth, ah(async (req, res) => {
  const job = await loadJob(req.params.jobId);
  if (!job) return err(res, 404, 'NOT_FOUND', 'Job not found');
  if (req.user.role !== 'super-admin' && job.company_id !== req.user.id) {
    return err(res, 403, 'FORBIDDEN', 'Not your job posting');
  }
  const { rows } = await pool.query(
    `${appSelect(true)} where a.job_id = $1 order by a.applied_at desc`, [job.id]);
  res.json(rows);
}));

router.get('/applications/company/:companyId', auth, ah(async (req, res) => {
  if (!isUuid(req.params.companyId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (req.user.role !== 'super-admin' && req.params.companyId !== req.user.id) {
    return err(res, 403, 'FORBIDDEN', 'Not your company');
  }
  const { rows } = await pool.query(
    `${appSelect(true)} where j.company_id = $1 order by a.applied_at desc`, [req.params.companyId]);
  void audit(req.user.id, 'application.list.view', 'job_applications', null, { companyId: req.params.companyId });
  res.json(rows);
}));

// Dashboard summary: the 4 counters + 5 recent applicants the employer
// dashboard renders. One request instead of the full applicant list that
// Applicants.jsx still uses. company_id comes
// from the session token only — never a client-supplied id.
router.get('/applications/employers/me/dashboard', auth, requireRole('employer'), ah(async (req, res) => {
  const companyId = req.user.id;
  const { rows: jobs } = await pool.query(
    `select j.id, j.title, j.status, j.location, j.vacancies,
            (select count(*)::int from job_applications a where a.job_id = j.id) as applicants
       from job_vacancies j where j.company_id = $1 order by j.created_at desc, j.id desc`, [companyId]);
  const { rows: [stats] } = await pool.query(
    `select count(*)::int as total_candidates,
            count(*) filter (where a.applied_at >= now() - interval '7 days')::int as new_this_week,
            count(*) filter (where a.status in ('Interview', 'Accepted', 'Placed'))::int as shortlisted,
            count(*) filter (where a.status in ('Accepted', 'Placed'))::int as placements
       from job_applications a
       join job_vacancies j on j.id = a.job_id
      where j.company_id = $1`, [companyId]);
  const { rows: recent } = await pool.query(
    `select a.id, a.status, a.applied_at, s.full_name as seeker_full_name, j.title as job_title
       from job_applications a
       join job_vacancies j on j.id = a.job_id
       left join job_seekers s on s.id = a.seeker_id
      where j.company_id = $1
      order by a.applied_at desc, a.id desc
      limit 5`, [companyId]);
  res.json({ jobs, stats: stats || {}, recent });
}));

// Application + history row in one transaction; seeker notify is best-effort.
router.post('/applications/:id/status', auth, ah(async (req, res) => {
  const app = await ownOrAdmin(req, res, await loadApp(req.params.id));
  if (!app) return;
  // BH-20/BH-21: presence, not null-ness, decides what is written. A key the
  // client omits leaves the column untouched; a key present with null/'' clears
  // it. interviewAt is an ISO instant whose offset (+08:00) is now explicit.
  const body = req.body || {};
  const { status } = body;
  const valid = ['Applied', 'Under Review', 'Interview', 'Accepted', 'Rejected', 'Placed', 'Terminated'];
  if (!valid.includes(status)) return err(res, 400, 'BAD_REQUEST', `status must be one of ${valid.join(', ')}`);
  const has = (key) => Object.hasOwn(body, key);
  const empty = (v) => v === null || v === '';
  const patch = { status };
  if (has('remarks')) patch.employer_notes = empty(body.remarks) ? null : body.remarks;
  if (has('employerNotes')) patch.employer_notes = empty(body.employerNotes) ? null : body.employerNotes;
  if (has('interviewAt')) {
    if (empty(body.interviewAt)) patch.interview_at = null;
    else {
      // NP-01: the leading date part must be a real calendar day — Date.parse
      // rolls 2026-02-31 into March, which reaches timestamptz as 22008.
      const day = typeof body.interviewAt === 'string' && /^(\d{4}-\d{2}-\d{2})/.exec(body.interviewAt);
      if (!day || Number.isNaN(Date.parse(body.interviewAt)) || !validDay(day[1])) {
        return err(res, 400, 'BAD_REQUEST', 'interviewAt must be a valid ISO timestamp');
      }
      patch.interview_at = body.interviewAt;
    }
  }
  if (has('interviewInstructions')) {
    if (body.interviewInstructions !== null && typeof body.interviewInstructions !== 'string') {
      return err(res, 400, 'BAD_REQUEST', 'interviewInstructions must be a string');
    }
    patch.interview_instructions = empty(body.interviewInstructions) ? null : body.interviewInstructions;
  }
  const keys = Object.keys(patch);
  await withTransaction(async (client) => {
    await client.query(
      `update job_applications set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
      [app.id, ...keys.map((k) => patch[k])]);
    await client.query(
      'insert into application_status_history (application_id, status, remarks, changed_by) values ($1,$2,$3,$4)',
      [app.id, status, body.remarks ?? null, req.user.id]);
  });
  void audit(req.user.id, `application.status.${status}`, 'job_applications', app.id);
  const updated = await loadApp(app.id);
  if (updated?.seeker_id) {
    void notifyUser(updated.seeker_id, { type: 'application', title: `Application ${status}`,
      message: `Your application for "${updated.job?.title}" is now ${status}.`, link: '/job-seeker/applications',
      email: { kind: 'application_status', jobTitle: updated.job?.title, status } });
  }
  res.json(updated);
}));

// Addendum B: employer credential reads — a job_applications row links the
// seeker to one of their jobs.
const credByLink = (table, order) => ah(async (req, res) => {
  const seekerId = req.params.seekerId;
  if (!isUuid(seekerId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (req.user.role !== 'super-admin' && seekerId !== req.user.id) {
    if (req.user.role !== 'employer') return err(res, 403, 'FORBIDDEN', 'Not your applicant');
    const { rows: link } = await pool.query(
      `select 1 from job_applications a join job_vacancies j on j.id = a.job_id
       where j.company_id = $1 and a.seeker_id = $2 limit 1`, [req.user.id, seekerId]);
    if (!link[0]) return err(res, 403, 'FORBIDDEN', 'Not your applicant');
  }
  const { rows } = await pool.query(`select * from ${table} where seeker_id = $1 order by ${order}`, [seekerId]);
  res.json(rows);
});
router.get('/applications/seekers/:seekerId/education', auth, credByLink('education', 'id desc'));
router.get('/applications/seekers/:seekerId/experience', auth, credByLink('work_experience', 'id desc'));
router.get('/applications/seekers/:seekerId/employment', auth, credByLink('employment_history', 'created_at desc'));

router.get('/applications/:id/history', auth, ah(async (req, res) => {
  const app = await loadApp(req.params.id, false);
  if (!app) return err(res, 404, 'NOT_FOUND', 'Application not found');
  if (req.user.role !== 'super-admin' && app.seeker_id !== req.user.id) {
    const job = await loadJob(app.job_id);
    if (!job || job.company_id !== req.user.id) return err(res, 403, 'FORBIDDEN', 'Not your application');
  }
  const { rows } = await pool.query(
    'select * from application_status_history where application_id = $1 order by changed_at asc', [app.id]);
  res.json(rows);
}));

export default router;
