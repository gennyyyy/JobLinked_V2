import { api } from '../lib/api';

// Seeker identity comes from the session token; seeker embeds and history
// writes moved server-side (single-query embeds, one transaction).
export async function applyToJob(jobId, seekerId) {
  void seekerId;
  return api.post('applications', { job_id: jobId });
}

export async function listBySeeker(seekerId) {
  void seekerId;
  return api.get('applications/mine');
}

export async function listByCompany(companyId) {
  return api.get(`applications/company/${companyId}`);
}

export async function getEmployerDashboard() {
  return api.get('applications/employers/me/dashboard');
}

export async function updateApplicationStatus(id, status, patch = {}) {
  return api.post(`applications/${id}/status`, { status, ...patch });
}

export async function getApplicationHistory(id) {
  return api.get(`applications/${id}/history`);
}
