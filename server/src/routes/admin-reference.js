import { Router } from 'express';
import { pool } from '../db.js';
import { auth, requireRole } from '../auth.js';
import { requirePermission, unheldKey } from '../middleware/permissions.js';
import { ah, err, audit, isNumericId } from '../util.js';

const router = Router();
const admin = [auth, requireRole('super-admin')];
// ADR-042: the role catalogue is read by Role Management AND by User Management
// (to assign a role), so reads accept either key; mutations stay roles-only.
const rolesRead = [...admin, requirePermission('roles.manage', 'users.manage')];
const rolesWrite = [...admin, requirePermission('roles.manage')];
const settingsAdmin = [...admin, requirePermission('settings.manage')];

router.get('/admin/reference/:category', ...settingsAdmin, ah(async (req, res) => {
  const { rows } = await pool.query(
    'select * from reference_data where category = $1 order by sort_order', [req.params.category]);
  res.json(rows);
}));

router.post('/admin/reference/:category', ...settingsAdmin, ah(async (req, res) => {
  const { value, sort_order = 0 } = req.body || {};
  if (req.params.category === 'custom_role') return err(res, 400, 'BAD_REQUEST', 'custom_role is managed via /admin/roles');
  // BH-36: same rules as PATCH — an object/number value or a junk sort_order
  // reached the pg columns and raised 22P02/22001 as a 500.
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80) {
    return err(res, 400, 'BAD_REQUEST', 'value must be 1-80 characters');
  }
  if (typeof sort_order !== 'number' || !Number.isInteger(sort_order) || sort_order < 0 || sort_order > 9999) {
    return err(res, 400, 'BAD_REQUEST', 'sort_order must be an integer 0-9999');
  }
  const trimmedValue = value.trim();
  try {
    const { rows } = await pool.query(
      'insert into reference_data (category, value, sort_order) values ($1,$2,$3) returning *',
      [req.params.category, trimmedValue, sort_order]);
    void audit(req.user.id, 'settings.reference.add', 'reference_data', null, { category: req.params.category, value: trimmedValue });
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return err(res, 409, 'CONFLICT', 'Reference value already exists');
    throw e;
  }
}));

// ─── Custom roles (super-admin defined, tag-only) ──────────────────────────
// Permission bundles stored as reference_data rows (category = 'custom_role').
// The 3 system roles stay fixed in the user_role enum + role tables; a custom
// role never creates a login identity. Assignment is a tag on the user's row
// (custom_role_id) — editable only from the Users page.
// Canonical permission catalog — labels included so the UI never needs a copy.
// validateRolePayload validates against ROLE_PERMISSION_KEYS (derived from the
// same list), so the two can never drift.
const ROLE_PERMISSIONS = [
  { key: "dashboard.view", label: "View Directory" },
  { key: "accreditation.manage", label: "Manage Accreditations" },
  { key: "jobs.manage", label: "Manage Job Posts" },
  { key: "users.manage", label: "Manage Users" },
  { key: "roles.manage", label: "Manage Roles" },
  { key: "reports.view", label: "View Reports" },
  { key: "logs.view", label: "View Audit Logs" },
  { key: "notifications.send", label: "Send System Notifications" },
  { key: "settings.manage", label: "Manage Settings" },
];
const ROLE_PERMISSION_KEYS = new Set(ROLE_PERMISSIONS.map((p) => p.key));
const ROLE_BASE_ROLES = ["super-admin", "employer", "job-seeker"];

function parseCustomRole(row) {
  const details = row.details || {};
  return {
    id: row.id,
    name: row.value,
    description: details.description || "",
    permissions: Array.isArray(details.permissions) ? details.permissions : [],
    base_role: ROLE_BASE_ROLES.includes(details.base_role) ? details.base_role : "super-admin",
    sort_order: row.sort_order ?? 0,
  };
}

function validateRolePayload(body) {
  const { name, description = "", permissions = [], base_role = "super-admin" } = body || {};
  if (!name || !String(name).trim()) return { error: "Role name is required" };
  if (!ROLE_BASE_ROLES.includes(base_role)) return { error: "base_role must be super-admin, employer, or job-seeker" };
  const clean = [...new Set((Array.isArray(permissions) ? permissions : []).filter((p) => ROLE_PERMISSION_KEYS.has(p)))];
  return { value: { name: String(name).trim(), description: String(description || "").trim(), permissions: clean, base_role } };
}

async function roleNameTaken(name, excludeId = null) {
  const { rows } = await pool.query(
    `select id from reference_data
      where category = 'custom_role' and lower(value) = lower($1)${excludeId ? ' and id <> $2' : ''}
      limit 1`,
    excludeId ? [name, excludeId] : [name]);
  return rows.length > 0;
}

// Every place a custom role can be granted: the three role tables and a pending
// admin invite. Deleting the reference_data row nulls each of them by FK
// (`on delete set null`), which resolveRole reads as break-glass full admin —
// so both delete paths refuse while this is non-zero.
async function roleReferenceCount(id) {
  const { rows } = await pool.query(
    `select count(*)::int c from (
       select 1 from super_admins where custom_role_id = $1
       union all select 1 from employers where custom_role_id = $1
       union all select 1 from job_seekers where custom_role_id = $1
       union all select 1 from admin_invites where custom_role_id = $1) t`, [id]);
  return rows[0].c;
}

router.get('/admin/permissions', ...rolesRead, ah(async (_req, res) => {
  res.json(ROLE_PERMISSIONS);
}));

router.get('/admin/roles', ...rolesRead, ah(async (req, res) => {
  const { rows } = await pool.query(
    `select * from reference_data where category = 'custom_role' order by sort_order, value`);
  res.json(rows.map(parseCustomRole));
}));

router.post('/admin/roles', ...rolesWrite, ah(async (req, res) => {
  const checked = validateRolePayload(req.body);
  if (checked.error) return err(res, 400, 'BAD_REQUEST', checked.error);
  // G-02: a role bundle is a grant — no key beyond the caller's own ceiling.
  const missing = unheldKey(req, checked.value.permissions);
  if (missing) return err(res, 403, 'FORBIDDEN', `Your assigned role does not include "${missing}"`);
  if (await roleNameTaken(checked.value.name)) return err(res, 409, 'CONFLICT', 'A role with this name already exists');
  const { rows } = await pool.query(
    `insert into reference_data (category, value, sort_order, details)
     values ('custom_role', $1, coalesce((select max(sort_order) + 1 from reference_data where category = 'custom_role'), 0), $2)
     returning *`,
    [checked.value.name, JSON.stringify({ description: checked.value.description, permissions: checked.value.permissions, base_role: checked.value.base_role })]);
  void audit(req.user.id, 'role.create', 'reference_data', rows[0].id, { name: checked.value.name });
  res.status(201).json(parseCustomRole(rows[0]));
}));

// G-02: the role that sets the caller's own ceiling is off limits. Compared as
// numbers: `/admin/roles/032` is the same row as `32`, and a string compare
// would let the guard be walked around.
const editsOwnRole = (req) => req.user?.customRoleId != null
  && Number(req.user.customRoleId) === Number(req.params.id);

router.patch('/admin/roles/:id', ...rolesWrite, ah(async (req, res) => {
  if (!isNumericId(req.params.id)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  if (editsOwnRole(req)) return err(res, 403, 'FORBIDDEN', 'You cannot edit the role assigned to you');
  const { rows: existing } = await pool.query(
    `select * from reference_data where id = $1 and category = 'custom_role'`, [req.params.id]);
  if (!existing[0]) return err(res, 404, 'NOT_FOUND', 'Custom role not found');
  const checked = validateRolePayload({ ...parseCustomRole(existing[0]), ...(req.body || {}) });
  if (checked.error) return err(res, 400, 'BAD_REQUEST', checked.error);
  // The merged bundle is what persists, so the ceiling applies to the result.
  const missing = unheldKey(req, checked.value.permissions);
  if (missing) return err(res, 403, 'FORBIDDEN', `Your assigned role does not include "${missing}"`);
  if (await roleNameTaken(checked.value.name, req.params.id)) return err(res, 409, 'CONFLICT', 'A role with this name already exists');
  const { rows } = await pool.query(
    `update reference_data set value = $2, details = $3 where id = $1 and category = 'custom_role' returning *`,
    [req.params.id, checked.value.name,
      JSON.stringify({ description: checked.value.description, permissions: checked.value.permissions, base_role: checked.value.base_role })]);
  void audit(req.user.id, 'role.update', 'reference_data', req.params.id, { name: checked.value.name });
  res.json(parseCustomRole(rows[0]));
}));

router.delete('/admin/roles/:id', ...rolesWrite, ah(async (req, res) => {
  if (!isNumericId(req.params.id)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  // G-02: deleting your own role nulls your tag — a silent break-glass promotion.
  if (editsOwnRole(req)) return err(res, 403, 'FORBIDDEN', 'You cannot delete the role assigned to you');
  const { rows: existing } = await pool.query(
    `select * from reference_data where id = $1 and category = 'custom_role'`, [req.params.id]);
  if (!existing[0]) return err(res, 404, 'NOT_FOUND', 'Custom role not found');
  // The FK is `on delete set null`, so deleting an assigned role would promote
  // every holder (and every pending invitee) to break-glass. Refuse until the
  // role is unassigned.
  const refs = await roleReferenceCount(req.params.id);
  if (refs > 0) {
    return err(res, 409, 'CONFLICT', `Role is still assigned to ${refs} account(s) or invite(s); unassign it first`);
  }
  await pool.query(`delete from reference_data where id = $1 and category = 'custom_role'`, [req.params.id]);
  void audit(req.user.id, 'role.delete', 'reference_data', req.params.id, { name: existing[0].value });
  res.json({ deleted: true });
}));

router.delete('/admin/reference/:id', ...settingsAdmin, ah(async (req, res) => {
  if (!isNumericId(req.params.id)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');
  const { rows } = await pool.query('select category from reference_data where id = $1', [req.params.id]);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Reference not found');
  // G-05: a tagged admin without roles.manage gets the SAME 404 a missing row
  // gets, so the status is not an oracle for "this id is a custom role".
  // A break-glass admin keeps full access.
  if (rows[0].category === 'custom_role' && req.user?.customRoleId &&
      !(Array.isArray(req.user?.permissions) && req.user.permissions.includes('roles.manage'))) {
    return err(res, 404, 'NOT_FOUND', 'Reference not found');
  }
  // BH-04: this path had no assignment check, so it could delete an assigned
  // custom role and null every holder's tag — the dedicated endpoint's guard,
  // bypassed. Same count, same refusal.
  if (rows[0].category === 'custom_role') {
    const refs = await roleReferenceCount(req.params.id);
    if (refs > 0) {
      return err(res, 409, 'CONFLICT', `Role is still assigned to ${refs} account(s) or invite(s); unassign it first`);
    }
  }
  const { rowCount } = await pool.query('delete from reference_data where id = $1', [req.params.id]);
  if (!rowCount) return err(res, 404, 'NOT_FOUND', 'Reference not found');
  void audit(req.user.id, 'settings.reference.remove', 'reference_data', req.params.id);
  res.json({ deleted: true });
}));

router.patch('/admin/reference/:id', ...settingsAdmin, ah(async (req, res) => {
  if (!isNumericId(req.params.id)) return err(res, 400, 'BAD_REQUEST', 'Invalid id');

  const { rows: found } = await pool.query(
    'select id, category, value, sort_order from reference_data where id = $1', [req.params.id]);
  if (!found[0]) return err(res, 404, 'NOT_FOUND', 'Reference not found');
  const existing = found[0];
  if (existing.category === 'custom_role') {
    return err(res, 400, 'BAD_REQUEST', 'custom_role is managed via /admin/roles');
  }

  const body = req.body || {};
  const hasValue = body.value !== undefined;
  const hasSort = body.sort_order !== undefined;
  if (!hasValue && !hasSort) return err(res, 400, 'BAD_REQUEST', 'Nothing to update');

  let trimmedValue;
  if (hasValue) {
    trimmedValue = String(body.value).trim();
    if (trimmedValue.length < 1 || trimmedValue.length > 80) {
      return err(res, 400, 'BAD_REQUEST', 'value must be 1-80 characters');
    }
    const { rows: dup } = await pool.query(
      'select id from reference_data where category = $1 and lower(value) = lower($2) and id <> $3',
      [existing.category, trimmedValue, req.params.id]);
    if (dup.length) return err(res, 409, 'CONFLICT', 'Reference value already exists');
  }

  let sortOrder;
  if (hasSort) {
    if (typeof body.sort_order !== 'number' || !Number.isInteger(body.sort_order) ||
        body.sort_order < 0 || body.sort_order > 9999) {
      return err(res, 400, 'BAD_REQUEST', 'sort_order must be an integer 0-9999');
    }
    sortOrder = body.sort_order;
  }

  const setClauses = [];
  const params = [];
  if (hasValue) { setClauses.push(`value = $${params.length + 1}`); params.push(trimmedValue); }
  if (hasSort) { setClauses.push(`sort_order = $${params.length + 1}`); params.push(sortOrder); }
  params.push(req.params.id);

  const { rows } = await pool.query(
    `update reference_data set ${setClauses.join(', ')} where id = $${params.length} returning *`,
    params);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Reference not found');

  void audit(req.user.id, 'settings.reference.update', 'reference_data', req.params.id,
    { category: rows[0].category, value: rows[0].value, sort_order: rows[0].sort_order });
  res.status(200).json(rows[0]);
}));

export default router;
