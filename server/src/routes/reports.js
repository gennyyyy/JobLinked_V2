import { Router } from 'express';
import { pool } from '../db.js';
import { auth, requireRole } from '../auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { ah, err, pageParams } from '../util.js';

const router = Router();
const admin = [auth, requireRole('super-admin'), requirePermission('reports.view')];

// Report SELECTs copied from admin.js (read-only reuse; admin.js untouched).
const SEEKER_COLS = 'id, full_name, email, phone, barangay_district, skills, employment_status, preferred_position, preferred_location';
const seekerJson = `json_build_object(${SEEKER_COLS.split(', ').map((c) => `'${c.trim()}', s.${c.trim()}`).join(', ')})`;
const APP_JOIN = `from job_applications a join job_vacancies j on j.id = a.job_id
  join employers e on e.id = j.company_id join job_seekers s on s.id = a.seeker_id`;
const APP_SELECT = `select a.*, json_build_object('id', j.id, 'title', j.title, 'location', j.location,
  'employers', json_build_object('company_name', e.company_name)) as job, ${seekerJson} as seeker ${APP_JOIN}`;

const s = (v) => (v === null || v === undefined ? '' : String(v));

// ponytail: exports cap at pageSize 500 / 2000 like the audit-log limit — a
// real "export everything" should stream; page through when a report outgrows it.
async function loadReport(type, pg) {
  // LIMIT/OFFSET tail for the row reports; the aggregate reports (barangay,
  // monthly) group down to a naturally bounded result and stay unpaginated.
  const bound = (order) => `${order} limit $${pg.vals.length + 1} offset $${pg.vals.length + 2}`;
  const params = () => [...pg.vals, pg.pageSize, (pg.page - 1) * pg.pageSize];
  // Frontend legacy names to canonical backend types.
  if (type === 'applications') type = 'applicants';
  if (type === 'jobs') type = 'vacancies';
  switch (type) {
    case 'applicants': {
      const { rows } = await pool.query(`${APP_SELECT} ${bound('order by a.applied_at desc')}`, params());
      return { title: 'Applicants report', headers: ['Seeker', 'Email', 'Job', 'Company', 'Status', 'Applied At'],
        rows: rows.map((a) => [s(a.seeker?.full_name), s(a.seeker?.email), s(a.job?.title),
          s(a.job?.employers?.company_name), s(a.status), s(a.applied_at)]) };
    }
    case 'vacancies': {
      const { rows } = await pool.query(
        `select j.*, json_build_object('id', e.id, 'company_name', e.company_name) as employers
         from job_vacancies j left join employers e on e.id = j.company_id ${bound('order by j.created_at desc, j.id desc')}`, params());
      return { title: 'Vacancies report', headers: ['Title', 'Company', 'Location', 'Status', 'Type', 'Created At'],
        rows: rows.map((j) => [s(j.title), s(j.employers?.company_name), s(j.location), s(j.status), s(j.employment_type), s(j.created_at)]) };
    }
    case 'placements': {
      const { rows } = await pool.query(
        `select a.*, json_build_object('id', j.id, 'title', j.title, 'company_id', j.company_id,
           'employers', json_build_object('id', e.id, 'company_name', e.company_name)) as job,
          ${seekerJson} as seeker ${APP_JOIN}
          where a.status in ('Accepted', 'Placed') ${bound('order by a.updated_at desc')}`, params());
      return { title: 'Placements report', headers: ['Seeker', 'Email', 'Job', 'Company', 'Status', 'Updated At'],
        rows: rows.map((a) => [s(a.seeker?.full_name), s(a.seeker?.email), s(a.job?.title),
          s(a.job?.employers?.company_name), s(a.status), s(a.updated_at)]) };
    }
    case 'seekers': {
      const { rows } = await pool.query(
        `select id, full_name, email, status, created_at from job_seekers ${bound('order by created_at desc')}`, params());
      return { title: 'Seekers report', headers: ['ID', 'Full Name', 'Email', 'Status', 'Created At'],
        rows: rows.map((r) => [s(r.id), s(r.full_name), s(r.email), s(r.status), s(r.created_at)]) };
    }
    case 'employers': {
      const { rows } = await pool.query(`select * from employers ${bound('order by created_at desc')}`, params());
      return { title: 'Employers report', headers: ['Company', 'Owner', 'Email', 'Status', 'Registered'],
        rows: rows.map((c) => [s(c.company_name), s(c.full_name), s(c.email), s(c.status), s(c.created_at)]) };
    }
    case 'barangay': {
      const { rows } = await pool.query(
        `select s.barangay_district as barangay, count(*)::int as placements ${APP_JOIN}
         where a.status in ('Accepted', 'Placed') and s.barangay_district is not null
         group by s.barangay_district order by placements desc`);
      return { title: 'Placements by barangay', headers: ['Barangay', 'Placements'],
        rows: rows.map((r) => [s(r.barangay), s(r.placements)]) };
    }
    case 'monthly': {
      const [{ rows: apps }, { rows: jobs }, { rows: seekers }] = await Promise.all([
        pool.query(`select to_char(applied_at, 'YYYY-MM') as m, count(*)::int as c from job_applications group by 1`),
        pool.query(`select to_char(created_at, 'YYYY-MM') as m, count(*)::int as c from job_vacancies group by 1`),
        pool.query(`select to_char(created_at, 'YYYY-MM') as m, count(*)::int as c from job_seekers group by 1`),
      ]);
      const byMonth = {};
      for (const [rs, k] of [[apps, 'applications'], [jobs, 'jobs'], [seekers, 'seekers']]) {
        for (const r of rs) byMonth[r.m] = { ...byMonth[r.m], [k]: r.c };
      }
      return { title: 'Monthly report', headers: ['Month', 'Applications', 'Jobs', 'Seekers'],
        rows: Object.keys(byMonth).sort().map((m) => [m, s(byMonth[m].applications || 0), s(byMonth[m].jobs || 0), s(byMonth[m].seekers || 0)]) };
    }
    default:
      return null;
  }
}

// Same builder as the frontend buildCSV (comma-join, quoted cells). B9: RFC 4180
// — embedded quotes are doubled so a cell cannot shift the columns after it;
// commas and newlines stay contained by the surrounding quotes.
// B17 (live pentest): CSV formula injection — a cell starting with =, +, -, @,
// tab, or CR executes as a formula/COMMAND when an admin opens the export in
// Excel (DDE). Excel's leading apostrophe convention marks the cell as text.
export const toCSV = (headers, rows) => [headers, ...rows].map((r) => r.map((c) => {
  let v = String(c);
  const _ls = v.match(/^ */)?.[0] || '';
  if (/^[=+\-@\t\r]/.test(v.slice(_ls.length))) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
}).join(',')).join('\n');

// BH-19: the Reports page used to count the first 500 rows of three lists.
// These read the whole range in SQL instead. "In range" is [from, to] with the
// whole `to` day included; placements read the current outcome of in-range
// applications ('Hired' is not an application_status — it was a dead branch).
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Date.parse rolls impossible days over (2026-02-31 parses as March); a
// round-trip check rejects them before the ::date casts can 500.
const validDay = (value) => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const HEADLINE_SQL = `select
  (select count(*) from job_vacancies
    where status = 'published' and created_at >= $1::date and created_at < ($2::date + interval '1 day'))::int as vacancies,
  (select coalesce(sum(vacancies), 0) from job_vacancies
    where status = 'published' and created_at >= $1::date and created_at < ($2::date + interval '1 day'))::int as openings,
  (select count(*) from job_applications
    where applied_at >= $1::date and applied_at < ($2::date + interval '1 day'))::int as applications,
  (select count(*) from job_applications
    where status = 'Placed' and applied_at >= $1::date and applied_at < ($2::date + interval '1 day'))::int as placements`;

// One bucket per month from..to. The join is clipped to the selected range, so
// the first/last month only counts the days inside it.
const MONTHS_SQL = `select to_char(m.month, 'YYYY-MM') as month,
  count(a.id)::int as applications,
  count(a.id) filter (where a.status = 'Placed')::int as placements
from generate_series(date_trunc('month', $1::date), date_trunc('month', $2::date), interval '1 month') as m(month)
left join job_applications a
  on a.applied_at >= greatest(m.month, $1::date)
 and a.applied_at < least(m.month + interval '1 month', $2::date + interval '1 day')
group by m.month
order by m.month`;

const SEEKERS_BY_BARANGAY_SQL = `select lower(btrim(barangay_district)) as key, count(*)::int as count
from job_seekers
where barangay_district is not null and btrim(barangay_district) <> ''
group by 1 order by count desc`;

const VACANCIES_BY_BARANGAY_SQL = `select lower(btrim(location)) as key, count(*)::int as count
from job_vacancies
where status = 'published' and created_at >= $1::date and created_at < ($2::date + interval '1 day')
  and location is not null and btrim(location) <> ''
group by 1 order by count desc`;

const APPLICATIONS_BY_BARANGAY_SQL = `select lower(btrim(s.barangay_district)) as key, count(*)::int as count
from job_applications a join job_seekers s on s.id = a.seeker_id
where a.applied_at >= $1::date and a.applied_at < ($2::date + interval '1 day')
  and s.barangay_district is not null and btrim(s.barangay_district) <> ''
group by 1 order by count desc`;

const PLACEMENTS_BY_BARANGAY_SQL = `select lower(btrim(s.barangay_district)) as key, count(*)::int as count
from job_applications a join job_seekers s on s.id = a.seeker_id
where a.status = 'Placed' and a.applied_at >= $1::date and a.applied_at < ($2::date + interval '1 day')
  and s.barangay_district is not null and btrim(s.barangay_district) <> ''
group by 1 order by count desc`;

const EMPLOYMENT_TYPES_SQL = `select employment_type as name, count(*)::int as value
from job_vacancies
where status = 'published' and employment_type is not null
group by employment_type order by value desc`;

router.get('/admin/reports/summary', ...admin, ah(async (req, res) => {
  const from = String(req.query.from ?? '');
  const to = String(req.query.to ?? '');
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || !validDay(from) || !validDay(to)) {
    return err(res, 400, 'BAD_REQUEST', 'from and to must be YYYY-MM-DD dates');
  }
  if (from > to) return err(res, 400, 'BAD_REQUEST', 'from must be on or before to');
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 > 3660) {
    return err(res, 400, 'BAD_REQUEST', 'range must be 3660 days or fewer');
  }
  const range = [from, to];
  const num = (value) => Number(value) || 0;
  const counts = (rows) => rows.map((row) => ({ key: row.key, count: num(row.count) }));
  const [headline, months, seekers, vacancies, applications, placements, types] = await Promise.all([
    pool.query(HEADLINE_SQL, range),
    pool.query(MONTHS_SQL, range),
    pool.query(SEEKERS_BY_BARANGAY_SQL),
    pool.query(VACANCIES_BY_BARANGAY_SQL, range),
    pool.query(APPLICATIONS_BY_BARANGAY_SQL, range),
    pool.query(PLACEMENTS_BY_BARANGAY_SQL, range),
    pool.query(EMPLOYMENT_TYPES_SQL),
  ]);
  const h = headline.rows[0] || {};
  return res.json({
    vacancies: num(h.vacancies),
    openings: num(h.openings),
    applications: num(h.applications),
    placements: num(h.placements),
    months: months.rows.map((row) => ({
      month: row.month,
      applications: num(row.applications),
      placements: num(row.placements),
    })),
    barangaySeekers: counts(seekers.rows),
    barangayVacancies: counts(vacancies.rows),
    barangayApplications: counts(applications.rows),
    barangayPlacements: counts(placements.rows),
    employmentTypes: types.rows.map((row) => ({ name: row.name, value: num(row.value) })),
  });
}));

const TYPES = ['applicants', 'vacancies', 'placements', 'employers', 'barangay', 'monthly', 'applications', 'jobs', 'seekers'];

router.get('/admin/reports/:type/export', ...admin, ah(async (req, res) => {
  const { type } = req.params;
  const format = String(req.query.format || 'csv');
  if (!TYPES.includes(type)) return err(res, 400, 'BAD_REQUEST', `type must be one of ${TYPES.join(', ')}`);
  if (format !== 'csv') return err(res, 400, 'BAD_REQUEST', 'format must be csv');
  const pg = pageParams(res, req.query, 500, 2000);
  if (!pg) return;
  const report = await loadReport(type, { ...pg, vals: [] });
  const base = `${type}-report`;
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
  return res.send(toCSV(report.headers, report.rows));
}));

export default router;
