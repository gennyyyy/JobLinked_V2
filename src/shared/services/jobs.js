import { api } from '../lib/api';

export async function getPublicStats() {
  return api.get('public/stats');
}

export async function listJobs({ search = '', location = '', field = '', employmentType = '', workArrangement = '', employer = '', salaryMin = null, salaryMax = null, experience = '', skills = '', status = null, fields = '', page = 1, pageSize = 10, order = 'created_at.desc', ranked = false } = {}) {
  return api.get('jobs', { search, location, field, employmentType, workArrangement, employer, experience, salaryMin, salaryMax, skills, status, fields, page, pageSize, order, ranked: ranked ? 1 : null });
}

// Card rows plus requirements for a bounded saved-jobs list (server caps at 500).
export async function listJobsByIds(ids) {
  return api.post('jobs/by-ids', { ids });
}

export async function getJob(id) {
  return api.get(`jobs/${id}`);
}

export async function getEmployer(id) {
  return api.get(`employers/${id}`);
}

// BH-41: owner/admin search runs server-side over title/description/
// requirements/office/location.
export async function listEmployerJobs(companyId, { status = null, page = 1, pageSize = 25, fields = '', search = '' } = {}) {
  return api.get(`employers/${companyId}/jobs`, { status, page, pageSize, fields, search });
}

// company_id is taken from the session token server-side, never the body.
export async function createJob(companyId, job) {
  void companyId;
  return api.post('jobs', job);
}

export async function updateJob(id, patch) {
  return api.patch(`jobs/${id}`, patch);
}

export async function changeJobStatus(id, status, remarks = null) {
  return api.post(`jobs/${id}/status`, { status, remarks });
}

export async function duplicateJob(id) {
  return api.post(`jobs/${id}/duplicate`);
}

export async function deleteJob(id) {
  return api.del(`jobs/${id}`);
}
