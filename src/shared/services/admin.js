import { api } from '../lib/api';

export async function getStats() {
  return api.get('admin/stats');
}

// BH-19: one SQL aggregate pass over the selected range — PESO report figures
// never come from capped list pages.
export async function getReportSummary(from, to) {
  return api.get('admin/reports/summary', { from, to });
}

export async function listUsers({
  role = null, search = '', status = null, skills = '', education = '', experience = '', page = 1, pageSize = 25,
} = {}) {
  return api.get('admin/users', { role, search, status, skills, education, experience, page, pageSize });
}

export async function updateUser(userId, patch) {
  return api.patch(`admin/users/${userId}`, patch);
}

export async function listCompanies({ status = null, page = 1, pageSize = 25 } = {}) {
  return api.get('admin/companies', { status, page, pageSize });
}

// BH-18: the audit log is a server-paged envelope ({ data, total, page,
// pageSize }); callers read `.data` and pass page/pageSize.
export async function listAuditLogs({
  page = 1, pageSize = 500, userId = '', action = '', from = '', to = '', search = '',
} = {}) {
  return api.get('admin/audit-logs', { page, pageSize, userId, action, from, to, search });
}

export async function listReferenceData(category) {
  return api.get(`admin/reference/${category}`);
}

export async function addReferenceData(category, value) {
  return api.post(`admin/reference/${category}`, { value });
}

export async function removeReferenceData(id) {
  return api.del(`admin/reference/${id}`);
}

// BH-18: server-side search over candidate/job/company + barangay filter.
export async function listAllApplications({
  status = null, search = '', barangay = '', page = 1, pageSize = 25,
} = {}) {
  return api.get('admin/applications', { status, search, barangay, page, pageSize });
}

// Exports are result-set exports, not screenshots: walk every server page with
// the same filters the table uses (500 is both routes' maximum page size).
const EXPORT_PAGE_SIZE = 500;
const EXPORT_LIMIT = 10000;

// ponytail: 10k export cap; stream if reports outgrow it
async function collectPages(list, filters) {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const { data = [], total = 0 } = (await list({ ...filters, page, pageSize: EXPORT_PAGE_SIZE })) || {};
    rows.push(...data);
    if (!data.length || rows.length >= Math.min(total, EXPORT_LIMIT)) break;
  }
  return rows.slice(0, EXPORT_LIMIT);
}

export async function exportApplications({ status = null, search = '', barangay = '' } = {}, list = listAllApplications) {
  return collectPages(list, { status, search, barangay });
}

export async function exportAuditLogs({ userId = '', action = '', from = '', to = '', search = '' } = {}, list = listAuditLogs) {
  return collectPages(list, { userId, action, from, to, search });
}

// BH-17: employment oversight pages in SQL and its tiles are global
// aggregates — never derived from the visible page.
export async function listEmployees({
  page = 1, pageSize = 25, status = null, employmentType = null, search = '',
} = {}) {
  return api.get('admin/employees', { page, pageSize, status, employment_type: employmentType, search });
}

export async function getEmployeeStats() {
  return api.get('admin/employees/stats');
}

// BH-40/BH-41: the admin ledger searches title/company on the server.
export async function listAllJobs({
  companyId = null, status = null, page = 1, pageSize = 25, search = '',
} = {}) {
  return api.get('admin/jobs', { status, company_id: companyId, page, pageSize, search });
}

// Default pageSize 100: the newest-first accreditation list doubles as the
// per-company "latest accreditation" lookup (badges, revoke/reinstate), so it
// needs a fuller page than the row-per-record tables. BH-18: status + company
// search run server-side; pending-first order is part of the route contract.
export async function listAllAccreditations({
  page = 1, pageSize = 100, status = null, search = '',
} = {}) {
  return api.get('admin/accreditations', { page, pageSize, status, search });
}

// Admin job edit (PATCH admin/jobs/:id) + publish/unpublish toggles.
export async function editJob(id, patch) {
  return api.patch(`admin/jobs/${id}`, patch);
}

export async function publishJob(id) {
  return api.post(`admin/jobs/${id}/publish`);
}

export async function unpublishJob(id) {
  return api.post(`admin/jobs/${id}/unpublish`);
}

// Request-document resubmission: PATCH accreditations/:id
// { status: 'resubmission', remarks }. Shape matches the admin accreditation
// contract (PATCH …/accreditations/:id { status, remarks? }).
export async function requestDocs(id, remarks) {
  return api.patch(`accreditations/${id}`, { status: 'resubmission', remarks });
}

// One confirmed access change can write a system-role row and a custom-role
// row; changeId (one UUID per dialog session) lets the history group them.
export async function assignRole(id, role, reason, changeId) {
  return api.post(`admin/users/${id}/role`, { role, reason, change_id: changeId });
}

// ─── Super-admin custom roles (catalog: Roles page; assignment: Users page) ──
// The permission catalog is server-owned: GET /admin/permissions, below as
// listPermissions. No client copy.
export async function listPermissions() {
  return api.get('admin/permissions');
}

export async function listRoles() {
  return api.get('admin/roles');
}

export async function createRole(payload) {
  return api.post('admin/roles', payload);
}

export async function updateRole(id, payload) {
  return api.patch(`admin/roles/${id}`, payload);
}

export async function deleteRole(id) {
  return api.del(`admin/roles/${id}`);
}

// Tag/untag a user with a custom role (Users page only). The reason rides on
// the audit row and is required for a real change.
export async function assignCustomRole(id, customRoleId, reason, changeId) {
  return api.post(`admin/users/${id}/custom-role`, { custom_role_id: customRoleId ?? null, reason, change_id: changeId });
}

// Admin-initiated invite (ADR-024): Supabase emails the invitee; their role row
// is created by POST /auth/provision when they accept.
export async function inviteUser(payload) {
  return api.post('admin/users/invite', payload);
}

// Admin-initiated account actions (Tasks 5/6). The reset email is sent by
// Supabase; the response never says whether the address exists.
export async function resetUserPassword(id) {
  return api.post(`admin/users/${id}/reset-password`);
}

// Drops every refresh token for the account (all devices signed out).
export async function forceSignOut(id) {
  return api.post(`admin/users/${id}/sign-out`);
}

export async function sendSystemNotification({ title, message, link = null, expires_at = null }) {
  return api.post('admin/system-notifications', { title, message, link, expires_at });
}

// Seeker profile children for the admin detail dialog (Addendum A admin reads).
export async function listSeekerEducation(id) {
  return api.get(`admin/seekers/${id}/education`);
}

export async function listSeekerExperience(id) {
  return api.get(`admin/seekers/${id}/experience`);
}

export async function listSeekerEmployment(id) {
  return api.get(`admin/seekers/${id}/employment`);
}
