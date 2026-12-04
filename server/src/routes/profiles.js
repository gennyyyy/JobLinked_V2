import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../db.js';
import { auth, requireRole } from '../auth.js';
import { ah, err, audit, notifyUser, notifyAdmins, buildFullName, isUuid, isNumericId, validDay, withTransaction } from '../util.js';
import { uploadSingle, uploadImage, uploadDir, relPath, mimeForExt } from '../upload.js';
import { putImage, getImage, deleteImage } from '../profileImages.js';
import { MAX_SKILLS, canonicalizeField, canonicalizeSkills } from '../vocabulary.js';
import { NAME_FIELDS, NAME_STAMP_SQL, NAME_GUARD_SQL, isNameChange, nameFieldError, nameLimitMessage } from '../nameChange.js';

const router = Router();

const SEEKER_ALLOW = ['first_name', 'middle_name', 'last_name', 'suffix', 'full_name', 'phone',
  'lot', 'block', 'house_number_unit', 'street_address', 'subdivision_building', 'barangay_district',
  'city_municipality', 'province_state', 'postal_code', 'country', 'nationality', 'birthdate', 'headline',
  'education_summary', 'experience_summary',
  'skills', 'field', 'employment_status', 'preferred_position', 'preferred_location'];
const EMPLOYER_ALLOW = ['first_name', 'middle_name', 'last_name', 'suffix', 'full_name', 'phone',
  'company_name', 'company_email', 'industry', 'house_number_unit', 'street_address',
  'subdivision_building', 'barangay_district', 'city_municipality', 'province_state',
  'postal_code', 'country', 'representative_email', 'representative_position', 'representative_phone',
  'website', 'description', 'logo_path'];
const LOWERCASE_FIELDS = new Set(['first_name', 'middle_name', 'last_name', 'suffix', 'full_name',
  'company_name', 'house_number_unit', 'lot', 'block', 'street_address', 'subdivision_building',
  'barangay_district', 'city_municipality', 'province_state', 'postal_code', 'country']);
// Declared `not null default ''` in job_seekers/employers — emptying one of these
// must persist '' (NULL violates the constraint and 500s the whole PATCH).
const REQUIRED_TEXT = new Set(['first_name', 'middle_name', 'last_name', 'suffix', 'full_name', 'country', 'nationality', 'company_name']);
const meRoutes = (path, table, role, allow) => {
  // ADR-040: expose image presence + version without ever selecting the bytes.
  const isEmployer = table === 'employers';
  const imageKind = isEmployer ? 'employer-logo' : 'seeker-avatar';
  const hasCol = isEmployer ? 'has_logo' : 'has_avatar';
  const versionCol = isEmployer ? 'logo_updated_at' : 'avatar_updated_at';
  router.get(path, auth, requireRole(role), ah(async (req, res) => {
    const { rows } = await pool.query(
      `select t.*, (i.owner_id is not null) as ${hasCol}, i.updated_at as ${versionCol}
         from ${table} t
         left join profile_images i on i.owner_id = t.id and i.kind = '${imageKind}'
        where t.id = $1`, [req.user.id]);
    if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Profile not found');
    res.json(rows[0]);
  }));
  router.patch(path, auth, requireRole(role), ah(async (req, res) => {
    if (req.body?.skills !== undefined && req.body.skills !== null && !Array.isArray(req.body.skills)) {
      return err(res, 400, 'BAD_REQUEST', 'skills must be an array');
    }
    if (req.body?.birthdate !== undefined && req.body.birthdate !== null && req.body.birthdate !== '' &&
        !validDay(req.body.birthdate)) {
      return err(res, 400, 'BAD_REQUEST', 'birthdate must be a valid date');
    }
    const patch = {};
    for (const c of allow) if (req.body?.[c] !== undefined) {
      const value = req.body[c];
      if (c === 'skills') {
        // Stored in the vocabulary's casing (ADR-042), compared case-insensitively:
        // "ms excel" saves as "MS Excel" and legacy backfilled rows stay valid.
        const skills = await canonicalizeSkills(value ?? []);
        if (!skills.ok) return err(res, 400, 'BAD_REQUEST', `skills must contain at most ${MAX_SKILLS} values`);
        patch[c] = skills.value;
      } else if (c === 'field') {
        const field = await canonicalizeField(value);
        if (!field.ok) return err(res, 400, 'BAD_REQUEST', 'field must be a listed job field');
        patch[c] = field.value;
      } else {
        patch[c] = value === '' ? (REQUIRED_TEXT.has(c) ? '' : null)
          : LOWERCASE_FIELDS.has(c) && typeof value === 'string' ? value.trim().toLowerCase()
            : value;
      }
    }
    // Fixed service scope: Santa Maria, Bulacan only (ADR-062).
    if (patch.city_municipality !== undefined) patch.city_municipality = 'santa maria';
    if (patch.province_state !== undefined) patch.province_state = 'bulacan';
    if (patch.postal_code !== undefined) patch.postal_code = '3022';
    // full_name is derived, not independently writable (ADR-046): when a name
    // component is patched, rebuild it from the patched (already normalized)
    // values plus the stored components the patch did not send. A patch that
    // sends ONLY full_name keeps the invite/legacy verbatim contract.
    // ADR-058: the same read also decides whether this patch changes the
    // displayed name, which gates the atomic 30-day cooldown in the UPDATE.
    let nameChanging = false;
    if (NAME_FIELDS.some((c) => patch[c] !== undefined) || patch.full_name !== undefined) {
      const { rows } = await pool.query(
        `select first_name, middle_name, last_name, suffix, full_name, name_changed_at from ${table} where id = $1`, [req.user.id]);
      const priorRow = rows[0] || {};
      // String-only names, policed on the fields this patch actually changes:
      // ADR-058 disables the name fields in the UI but the forms still send the
      // unchanged values, so a pre-rule stored name must not 400 an unrelated save.
      for (const c of [...NAME_FIELDS, 'full_name']) {
        if (patch[c] === undefined) continue;
        if (String(patch[c] ?? '').trim().toLowerCase() === String(priorRow[c] ?? '').trim().toLowerCase()) continue;
        const issue = nameFieldError(c, patch[c]);
        if (issue) return err(res, 400, 'BAD_REQUEST', issue);
      }
      if (NAME_FIELDS.some((c) => patch[c] !== undefined)) {
        patch.full_name = buildFullName(
          ...NAME_FIELDS.map((c) => (patch[c] !== undefined ? patch[c] : priorRow[c])),
        );
      }
      nameChanging = isNameChange(patch, priorRow);
    }
    if (!Object.keys(patch).length) return err(res, 400, 'BAD_REQUEST', 'Nothing to update');
    const keys = Object.keys(patch);
    const { rows } = await pool.query(
      `update ${table} set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}${nameChanging ? NAME_STAMP_SQL : ''}, updated_at = now()
        where id = $1${nameChanging ? NAME_GUARD_SQL : ''} returning *`,
      [req.user.id, ...keys.map((k) => patch[k])]);
    if (!rows[0]) {
      if (!nameChanging) return err(res, 404, 'NOT_FOUND', 'Profile not found');
      const { rows: probe } = await pool.query(`select name_changed_at from ${table} where id = $1`, [req.user.id]);
      if (!probe[0]) return err(res, 404, 'NOT_FOUND', 'Profile not found');
      return err(res, 409, 'NAME_CHANGE_LIMIT', nameLimitMessage(probe[0].name_changed_at));
    }
    void audit(req.user.id, 'profile.update', table, req.user.id, { fields: keys });
    res.json(rows[0]);
  }));
};
meRoutes('/employers/me', 'employers', 'employer', EMPLOYER_ALLOW);
meRoutes('/seekers/me', 'job_seekers', 'job-seeker', SEEKER_ALLOW);

// ─── Profile images (ADR-040) ───────────────────────────────────────────────
// Small images live in Postgres (profile_images); accreditation documents stay
// on disk. The bytes are never part of a profile SELECT — only presence/version.
const sendImage = (res, image, { publicImage = false } = {}) => {
  // Logos are versioned by ?v=<updated_at> (CompanyProfile), so a long public
  // cache can never serve a replaced logo. Avatars are fetched with the bearer
  // token and must revalidate, otherwise a freshly replaced photo would show
  // the previous bytes until max-age expired.
  res.setHeader('Cache-Control', publicImage ? 'public, max-age=300' : 'private, max-age=0, must-revalidate');
  if (!publicImage) res.vary('Authorization');
  res.type(image.mime);
  res.setHeader('Content-Length', String(image.bytes.length));
  res.send(image.bytes);
};

const upsertImage = async (req, res, ownerId, kind) => {
  const mime = mimeForExt(req.imageExt);
  const row = await putImage(ownerId, kind, mime, req.file.buffer);
  void audit(req.user.id, kind === 'seeker-avatar' ? 'avatar.update' : 'logo.update', 'profile_images', ownerId);
  res.status(201).json({ ok: true, mime, updated_at: row.updated_at });
};

router.post('/seekers/me/avatar', auth, requireRole('job-seeker'), uploadImage(), ah(async (req, res) => {
  await upsertImage(req, res, req.user.id, 'seeker-avatar');
}));

router.delete('/seekers/me/avatar', auth, requireRole('job-seeker'), ah(async (req, res) => {
  const deleted = await deleteImage(req.user.id, 'seeker-avatar');
  if (deleted) void audit(req.user.id, 'avatar.remove', 'profile_images', req.user.id);
  res.json({ deleted });
}));

router.get('/seekers/:id/avatar', auth, ah(async (req, res) => {
  const seekerId = req.params.id;
  if (!isUuid(seekerId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (req.user.role !== 'super-admin' && seekerId !== req.user.id) {
    if (req.user.role !== 'employer') return err(res, 403, 'FORBIDDEN', 'Not your applicant');
    const { rows } = await pool.query(
      `select 1 from job_applications a join job_vacancies j on j.id = a.job_id
        where j.company_id = $1 and a.seeker_id = $2 limit 1`, [req.user.id, seekerId]);
    if (!rows[0]) return err(res, 403, 'FORBIDDEN', 'Not your applicant');
  }
  const image = await getImage(seekerId, 'seeker-avatar');
  if (!image) return err(res, 404, 'NOT_FOUND', 'Avatar not found');
  sendImage(res, image);
}));

router.post('/employers/me/logo', auth, requireRole('employer'), uploadImage(), ah(async (req, res) => {
  await upsertImage(req, res, req.user.id, 'employer-logo');
}));

router.delete('/employers/me/logo', auth, requireRole('employer'), ah(async (req, res) => {
  const deleted = await deleteImage(req.user.id, 'employer-logo');
  if (deleted) void audit(req.user.id, 'logo.remove', 'profile_images', req.user.id);
  res.json({ deleted });
}));

// Public: a company logo is business branding and must render on public cards.
router.get('/employers/:id/logo', ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Logo not found');
  const image = await getImage(req.params.id, 'employer-logo');
  if (!image) return err(res, 404, 'NOT_FOUND', 'Logo not found');
  sendImage(res, image, { publicImage: true });
}));

const ACC_STATUSES = ['none', 'pending', 'approved', 'rejected', 'resubmission', 'revoked'];
const accSelect = `select a.*, json_build_object('full_name', s.full_name) as decided_by
  from employer_accreditations a left join super_admins s on s.id = a.decided_by`;

router.post('/accreditations', auth, requireRole('employer'), ah(async (req, res) => {
  // employers.accreditation_status sync is handled by the DB trigger.
  const { rows } = await pool.query(
    `insert into employer_accreditations (company_id, status) values ($1, 'pending')
     on conflict (company_id) where status = 'pending'
     do update set submitted_at = now()
     returning *`, [req.user.id]);
  void audit(req.user.id, 'accreditation.submit', 'employer_accreditations', rows[0].id);
  void notifyAdmins({ type: 'accreditation', title: 'Accreditation awaiting review',
    message: 'A new employer accreditation application is waiting for PESO review.', link: '/super-admin/accreditation' });
  res.status(201).json(rows[0]);
}));

router.get('/accreditations/company/:companyId', auth, ah(async (req, res) => {
  if (!isUuid(req.params.companyId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (req.user.role !== 'super-admin' && req.params.companyId !== req.user.id) {
    return err(res, 403, 'FORBIDDEN', 'Not your company');
  }
  const { rows } = await pool.query(`${accSelect} where a.company_id = $1 order by a.submitted_at desc`, [req.params.companyId]);
  res.json(rows);
}));

router.patch('/accreditations/:id', auth, requireRole('super-admin'), ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Accreditation not found');
  const { status, remarks = null } = req.body || {};
  if (!ACC_STATUSES.includes(status)) return err(res, 400, 'BAD_REQUEST', `status must be one of ${ACC_STATUSES.join(', ')}`);
  const terminal = ['approved', 'rejected', 'revoked'].includes(status);
  const { rows } = await pool.query(
    `update employer_accreditations set status = $2, remarks = $3, decided_by = $4${terminal ? ', decided_at = now()' : ''}
     where id = $1 returning *`, [req.params.id, status, remarks, req.user.id]);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Accreditation not found');
  void audit(req.user.id, `accreditation.${status}`, 'employer_accreditations', rows[0].id);
  if (['approved', 'rejected', 'resubmission', 'revoked'].includes(status)) {
    // ADR-060: status only — no company name, no PESO remarks (the employer
    // reads the remarks on the accreditation page).
    const { rows: crows } = await pool.query('select id from employers where id = $1', [rows[0].company_id]);
    if (crows[0]) {
      void notifyUser(crows[0].id, { type: 'accreditation', title: `Accreditation ${status}`,
        message: `Your accreditation has been ${status}.`,
        link: '/employer/accreditation' });
    }
  }
  res.json(rows[0]);
}));

const docSelect = `select d.*,
  json_build_object('full_name', s.full_name) as reviewed_by,
  json_build_object('id', e.id, 'company_name', e.company_name) as company
from employer_documents d
left join super_admins s on s.id = d.reviewed_by
left join employers e on e.id = d.company_id`;

// F-04: doc_type lands in employer_documents and is rendered in the PESO review
// UI and the admin notification. The accreditation screen offers exactly these
// nine documents (src/shared/constants.js DOC_TYPES); that list is a UI hint,
// this set is the trust boundary.
export const DOC_TYPES = new Set([
  'Letter of Intent', 'Company Profile', 'Business Permit', 'DOLE Certificate', 'Job Orders',
  'PhilJobNet Accreditation', 'Pag-IBIG Registration', 'PhilHealth Registration',
  'Fire Safety Inspection Certificate',
]);

// multer has already written the file: a rejected upload must not orphan it.
const rejectUpload = (req, res, message) => {
  try { fs.unlinkSync(req.file.path); } catch { /* compensation best-effort */ }
  return err(res, 400, 'BAD_REQUEST', message);
};

const checkedDocType = (req, res) => {
  const { doc_type } = req.body || {};
  if (!doc_type) { rejectUpload(req, res, 'doc_type is required'); return null; }
  if (!DOC_TYPES.has(doc_type)) {
    rejectUpload(req, res, `doc_type must be one of: ${[...DOC_TYPES].join(', ')}`);
    return null;
  }
  return doc_type;
};

async function storeDocument(companyId, docType, accreditationId, file) {
  const rel = relPath('documents', companyId, path.basename(file.path));
  try {
    // A client-supplied accreditation id must never link this document to
    // another company's record — verify ownership, and drop it if it isn't ours.
    // A malformed id is dropped like an unknown one: never a 22P02 500.
    let accreditation = accreditationId && isUuid(accreditationId) ? accreditationId : null;
    if (accreditation) {
      const { rows: owned } = await pool.query(
        'select 1 from employer_accreditations where id = $1 and company_id = $2',
        [accreditation, companyId]);
      accreditation = owned[0] ? accreditation : null;
    }
    const { rows } = await pool.query(
      `insert into employer_documents (company_id, accreditation_id, doc_type, file_path, file_name)
       values ($1,$2,$3,$4,$5) returning *`, [companyId, accreditation, docType, rel, String(file.originalname || '').replace(/[\r\n\0]/g, '').slice(0, 255)]);
    return rows[0];
  } catch (e) {
    try { fs.unlinkSync(file.path); } catch { /* compensation best-effort */ }
    throw e;
  }
}

async function notifyDocAdmins(docType) {
  try {
    // ADR-060: no employer identity in the admin notification — the review
    // queue names the company.
    await notifyAdmins({ type: 'document', title: 'New document for review',
      message: `An employer uploaded ${String(docType).replace(/_/g, ' ')} for PESO verification.`,
      link: '/super-admin/accreditation' });
  } catch { /* ponytail: best-effort, never fails the upload */ }
}

router.post('/documents', auth, requireRole('employer'), uploadSingle('documents'), ah(async (req, res) => {
  const { accreditation_id = null } = req.body || {};
  const doc_type = checkedDocType(req, res);
  if (!doc_type) return;
  const doc = await storeDocument(req.user.id, doc_type, accreditation_id, req.file);
  void audit(req.user.id, 'document.upload', 'employer_documents', doc.id, { doc_type });
  void notifyDocAdmins(doc_type);
  res.status(201).json(doc);
}));

router.get('/documents/company/:companyId', auth, ah(async (req, res) => {
  if (!isUuid(req.params.companyId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (req.user.role !== 'super-admin' && req.params.companyId !== req.user.id) {
    return err(res, 403, 'FORBIDDEN', 'Not your company');
  }
  const { rows } = await pool.query(`${docSelect} where d.company_id = $1 order by d.uploaded_at desc`, [req.params.companyId]);
  res.json(rows);
}));

router.patch('/documents/:id', auth, requireRole('super-admin'), ah(async (req, res) => {
  // S1: a malformed id must answer 404 like every sibling route, not raise
  // PG 22P02 on `where id = $1` and surface as a 500.
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Document not found');
  const { status, remarks = null } = req.body || {};
  if (!['pending', 'verified', 'rejected', 'missing'].includes(status)) {
    return err(res, 400, 'BAD_REQUEST', 'status must be pending, verified, rejected, or missing');
  }
  const { rows } = await pool.query(
    `update employer_documents set status = $2, remarks = $3, reviewed_by = $4, reviewed_at = now()
     where id = $1 returning *`, [req.params.id, status, remarks, req.user.id]);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Document not found');
  void audit(req.user.id, `document.${status}`, 'employer_documents', rows[0].id);
  if (['verified', 'rejected', 'missing'].includes(status)) {
    const { rows: crows } = await pool.query('select id from employers where id = $1', [rows[0].company_id]);
    if (crows[0]) {
      void notifyUser(crows[0].id, { type: 'document', title: `Document ${status}`,
        message: `Your ${String(rows[0].doc_type).replace(/_/g, ' ')} document was ${status}.`,
        link: '/employer/accreditation' });
    }
  }
  res.json(rows[0]);
}));

// Raw file store for the documents bucket; creates the employer_documents row when doc_type is given.
router.post('/files/documents', auth, requireRole('employer'), uploadSingle('documents'), ah(async (req, res) => {
  const { accreditation_id = null } = req.body || {};
  // F-04: mirror POST /documents — without a valid doc_type there is no
  // employer_documents row, no audit, no read/delete path: multer has already
  // written a 5 MB file nobody can ever reach. Reject AND unlink the orphan.
  const doc_type = checkedDocType(req, res);
  if (!doc_type) return;
  const rel = relPath('documents', req.user.id, path.basename(req.file.path));
  const document = await storeDocument(req.user.id, doc_type, accreditation_id, req.file);
  void audit(req.user.id, 'document.upload', 'employer_documents', document.id, { doc_type });
  void notifyDocAdmins(doc_type);
  res.status(201).json({ path: rel, document });
}));

// ADR-066: one resume per seeker — a re-upload replaces the row in place (id
// kept, so applicant views always resolve the current file) and unlinks the
// previous file after commit. The advisory lock serialises concurrent uploads.
router.post('/files/resumes', auth, requireRole('job-seeker'), uploadSingle('resumes'), ah(async (req, res) => {
  const rel = relPath('resumes', req.user.id, path.basename(req.file.path));
  const fileName = String(req.file.originalname || '').replace(/[\r\n\0]/g, '').slice(0, 255);
  let oldFile = null;
  let row;
  try {
    row = await withTransaction(async (client) => {
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [req.user.id]);
      const { rows: existing } = await client.query('select file_path from resumes where seeker_id = $1', [req.user.id]);
      if (existing[0]) {
        oldFile = existing[0].file_path;
        const { rows } = await client.query(
          'update resumes set file_path = $1, file_name = $2, uploaded_at = now() where seeker_id = $3 returning *',
          [rel, fileName, req.user.id]);
        return rows[0];
      }
      const { rows } = await client.query(
        'insert into resumes (seeker_id, file_path, file_name) values ($1,$2,$3) returning *',
        [req.user.id, rel, fileName]);
      return rows[0];
    });
  } catch (e) {
    // B4: multer already wrote the file to disk — a failed write must not leak
    // the orphan. Same compensation as storeDocument.
    try { fs.unlinkSync(req.file.path); } catch { /* compensation best-effort */ }
    throw e;
  }
  if (oldFile && oldFile !== rel) {
    try { fs.unlinkSync(path.join(uploadDir, oldFile)); } catch { /* file already gone */ }
    try { fs.rmdirSync(path.dirname(path.join(uploadDir, oldFile))); } catch { /* not empty or missing */ }
  }
  void audit(req.user.id, 'resume.upload', 'resumes', rel);
  res.status(201).json({ path: rel, resume: row });
}));

// Own resume list (listResumes). Registered before the /files/:bucket/* reader
// so `mine` is never treated as a file path.
router.get('/files/resumes/mine', auth, requireRole('job-seeker'), ah(async (req, res) => {
  const { rows } = await pool.query('select * from resumes where seeker_id = $1 order by uploaded_at desc', [req.user.id]);
  res.json(rows);
}));

router.delete('/files/resumes/:id', auth, requireRole('job-seeker'), ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Resume not found');
  const { rows } = await pool.query(
    'delete from resumes where id = $1 and seeker_id = $2 returning file_path', [req.params.id, req.user.id]);
  // Not found and not owned answer the same 404: the id is never a probe.
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Resume not found');
  const abs = path.join(uploadDir, rows[0].file_path);
  try { fs.unlinkSync(abs); } catch { /* file already gone */ }
  // Remove the per-user folder once its last file is gone (audit F10).
  try { fs.rmdirSync(path.dirname(abs)); } catch { /* not empty or missing */ }
  void audit(req.user.id, 'resume.delete', 'resumes', req.params.id);
  res.json({ deleted: true });
}));

// Addendum A: seeker profile children. Education/experience are seeker-owned
// CRUD; employment_history is trigger-written, read-only.
const seekerChild = (path, table, order, allow = null, required = []) => {
  // BH-23: work_experience.start_date/end_date are `date` columns with CHECK
  // (end >= start). An unparsable or impossible date raised 22007/22008 and a
  // reversed range 23514, all 500s. POST checks format AND order (the form
  // wants a field message); PATCH checks format only — the CHECK is the
  // backstop there.
  const badDateKey = (values) =>
    ['start_date', 'end_date'].find((k) => values?.[k] != null && values[k] !== '' && !validDay(values[k]));
  const filled = (v) => v != null && v !== '';
  router.get(path, auth, requireRole('job-seeker'), ah(async (req, res) => {
    const { rows } = await pool.query(`select * from ${table} where seeker_id = $1 order by ${order}`, [req.user.id]);
    res.json(rows);
  }));
  if (!allow) return;
  router.post(path, auth, requireRole('job-seeker'), ah(async (req, res) => {
    for (const k of required) {
      if (req.body?.[k] === undefined || req.body?.[k] === null || req.body?.[k] === '') {
        return err(res, 400, 'BAD_REQUEST', `${k} is required`);
      }
    }
    for (const k of ['start_year', 'end_year']) {
      if (req.body?.[k] !== undefined && req.body[k] !== null && req.body[k] !== '' &&
          !Number.isInteger(Number(req.body[k]))) {
        return err(res, 400, 'BAD_REQUEST', `${k} must be an integer`);
      }
    }
    const badDate = badDateKey(req.body);
    if (badDate) return err(res, 400, 'BAD_REQUEST', `${badDate} must be a valid date`);
    if (table === 'work_experience' && filled(req.body?.start_date) && filled(req.body?.end_date) &&
        Date.parse(String(req.body.start_date)) > Date.parse(String(req.body.end_date))) {
      return err(res, 400, 'BAD_REQUEST', 'end_date must be on or after start_date');
    }
    if (table === 'education' && filled(req.body?.start_year) && filled(req.body?.end_year) &&
        Number(req.body.start_year) > Number(req.body.end_year)) {
      return err(res, 400, 'BAD_REQUEST', 'end_year must be >= start_year');
    }
    const keys = allow.filter((c) => req.body?.[c] !== undefined);
    if (!keys.length) return err(res, 400, 'BAD_REQUEST', 'Nothing to add');
    const { rows } = await pool.query(
      `insert into ${table} (seeker_id, ${keys.join(', ')}) values ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) returning *`,
      [req.user.id, ...keys.map((k) => {
        const value = req.body[k];
        return value === '' ? null : table === 'education' && typeof value === 'string' ? value.trim().toLowerCase() : value;
      })]);
    void audit(req.user.id, `${table}.create`, table, rows[0].id);
    res.status(201).json(rows[0]);
  }));
  router.delete(`${path}/:id`, auth, requireRole('job-seeker'), ah(async (req, res) => {
    if (!isNumericId(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Entry not found');
    const { rowCount } = await pool.query(`delete from ${table} where id = $1 and seeker_id = $2`, [req.params.id, req.user.id]);
    if (!rowCount) return err(res, 404, 'NOT_FOUND', 'Entry not found');
    void audit(req.user.id, `${table}.delete`, table, req.params.id);
    res.json({ deleted: true });
  }));
  if (allow) {
    router.patch(`${path}/:id`, auth, requireRole('job-seeker'), ah(async (req, res) => {
      if (!isNumericId(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Entry not found');
      const patch = {};
      for (const c of allow) if (req.body?.[c] !== undefined) {
        const value = req.body[c];
        patch[c] = value === '' ? null
          : table === 'education' && typeof value === 'string' ? value.trim().toLowerCase()
            : value;
      }
      for (const k of ['start_year', 'end_year']) {
        if (patch[k] !== undefined && patch[k] !== null && !Number.isInteger(Number(patch[k]))) {
          return err(res, 400, 'BAD_REQUEST', `${k} must be an integer`);
        }
      }
      const badDate = badDateKey(patch);
      if (badDate) return err(res, 400, 'BAD_REQUEST', `${badDate} must be a valid date`);
      if (!Object.keys(patch).length) return err(res, 400, 'BAD_REQUEST', 'Nothing to update');
      const keys = Object.keys(patch);
      const { rows } = await pool.query(
        `update ${table} set ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} where id = $1 and seeker_id = $2 returning *`,
        [req.params.id, req.user.id, ...keys.map((k) => patch[k])]);
      if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Entry not found');
      void audit(req.user.id, `${table}.update`, table, rows[0].id);
      res.json(rows[0]);
    }));
  }
};
seekerChild('/seekers/me/education', 'education', 'id desc',
  ['level', 'school', 'field', 'start_year', 'end_year'], ['level', 'school']);
seekerChild('/seekers/me/experience', 'work_experience', 'id desc',
  ['company', 'position', 'start_date', 'end_date', 'description'], ['company', 'position']);
seekerChild('/seekers/me/employment', 'employment_history', 'created_at desc');

// Replaces signedUrl: auth + ownership check (own resume, own-company document,
// or admin; an employer reads an applicant's resume via an application link).
router.get('/files/:bucket/*', auth, ah(async (req, res) => {
  const { bucket } = req.params;
  if (!['documents', 'resumes'].includes(bucket)) return err(res, 404, 'NOT_FOUND', 'Unknown bucket');
  const rel = req.params[0] || '';
  const abs = path.normalize(path.join(uploadDir, bucket, rel));
  if (!abs.startsWith(path.join(uploadDir, bucket) + path.sep)) {
    return err(res, 400, 'BAD_REQUEST', 'Invalid path');
  }
  const fullRel = `${bucket}/${rel}`;
  let fileName = path.basename(abs);
  if (req.user.role !== 'super-admin') {
    if (bucket === 'resumes') {
      const { rows } = await pool.query('select seeker_id, file_name from resumes where file_path = $1', [fullRel]);
      if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'File not found');
      fileName = rows[0].file_name || fileName;
      if (rows[0].seeker_id !== req.user.id) {
        // ADR-066: same application-link rule that gates applicant education
        // and experience reads.
        if (req.user.role !== 'employer') return err(res, 403, 'FORBIDDEN', 'Not your file');
        const { rows: link } = await pool.query(
          `select 1 from job_applications a join job_vacancies j on j.id = a.job_id
           where j.company_id = $1 and a.seeker_id = $2 limit 1`, [req.user.id, rows[0].seeker_id]);
        if (!link[0]) return err(res, 403, 'FORBIDDEN', 'Not your file');
      }
    } else {
      const { rows } = await pool.query('select file_name from employer_documents where file_path = $1 and company_id = $2', [fullRel, req.user.id]);
      if (!rows[0]) return err(res, 403, 'FORBIDDEN', 'Not your file');
      fileName = rows[0].file_name || fileName;
    }
  }
  if (!fs.existsSync(abs)) return err(res, 404, 'NOT_FOUND', 'File not found');
  void audit(req.user.id, 'document.view', bucket, fullRel);
  // Private PII (audit F5): never let a shared cache reuse a document.
  res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
  res.vary('Authorization');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(String(fileName)).replace(/["\r\n]/g, '')}"`);
  res.sendFile(abs);
}));

// Public: filtered employer profile projection (ADR-048). No PII.
router.get('/employers/:id', ah(async (req, res) => {
  const id = req.params.id;
  if (!isUuid(id)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  const { rows } = await pool.query(
    `select e.id, e.company_name, e.industry, e.description, e.website, e.city_municipality,
            e.province_state, e.barangay_district, e.accreditation_status, e.created_at, e.logo_path,
            i.updated_at as logo_updated_at
       from employers e
       left join profile_images i on i.owner_id = e.id and i.kind = 'employer-logo'
      where e.id = $1 and e.status = 'active'`, [id]);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Employer not found');
  res.json(rows[0]);
}));

// ─── Document petitions (ADR-054) ─────────────────────────────────────────────
router.post('/petitions', auth, requireRole('employer'), ah(async (req, res) => {
  const { doc_type, reason, accreditation_id = null } = req.body || {};
  if (!doc_type || !DOC_TYPES.has(doc_type)) return err(res, 400, 'BAD_REQUEST', `doc_type must be one of: ${[...DOC_TYPES].join(', ')}`);
  const trimmed = String(reason || '').trim();
  if (trimmed.length < 10) return err(res, 400, 'BAD_REQUEST', 'reason must be at least 10 characters');
  let accreditation = accreditation_id && isUuid(accreditation_id) ? accreditation_id : null;
  if (accreditation) {
    const { rows: owned } = await pool.query('select 1 from employer_accreditations where id=$1 and company_id=$2', [accreditation, req.user.id]);
    if (!owned[0]) return err(res, 403, 'FORBIDDEN', 'Not your accreditation');
  }
  try {
    const { rows } = await pool.query(
      `insert into employer_document_petitions (company_id, accreditation_id, doc_type, reason)
       values ($1,$2,$3,$4) returning *`, [req.user.id, accreditation, doc_type, trimmed]);
    void audit(req.user.id, 'petition.create', 'employer_document_petitions', rows[0].id, { doc_type });
    void notifyAdmins({ type: 'petition', title: 'Document petition awaiting review',
      message: `An employer filed a petition for a missing ${doc_type}.`, link: '/super-admin/accreditation' });
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return err(res, 409, 'CONFLICT', 'A pending petition for this document already exists');
    throw e;
  }
}));

router.get('/petitions/company/:companyId', auth, ah(async (req, res) => {
  if (!isUuid(req.params.companyId)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (req.user.role !== 'super-admin' && req.params.companyId !== req.user.id) {
    return err(res, 403, 'FORBIDDEN', 'Not your company');
  }
  const { rows } = await pool.query(
    `select * from employer_document_petitions where company_id=$1 order by created_at desc`,
    [req.params.companyId]);
  res.json(rows);
}));

router.patch('/petitions/:id', auth, requireRole('super-admin'), ah(async (req, res) => {
  if (!isUuid(req.params.id)) return err(res, 404, 'NOT_FOUND', 'Petition not found');
  const { status, remarks = null } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return err(res, 400, 'BAD_REQUEST', 'status must be approved or rejected');
  const { rows } = await pool.query(
    `update employer_document_petitions set status=$2, remarks=$3, decided_by=$4, decided_at=now()
     where id=$1 returning *`, [req.params.id, status, remarks, req.user.id]);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Petition not found');
  void audit(req.user.id, `petition.${status}`, 'employer_document_petitions', rows[0].id);
  const { rows: crows } = await pool.query('select id from employers where id=$1', [rows[0].company_id]);
  if (crows[0]) {
    void notifyUser(crows[0].id, { type: 'petition', title: `Petition ${status}`,
      message: `Your petition for ${rows[0].doc_type} was ${status}.`,
      link: '/employer/accreditation' });
  }
  res.json(rows[0]);
}));

export default router;
