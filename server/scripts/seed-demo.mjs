#!/usr/bin/env node
// Demo data reset for presentation day (plan: docs/plan/2026-11-28-demo-data-reset.md).
//
//   node scripts/seed-demo.mjs                 # dry run: purge counts + keep list, no writes
//   node scripts/seed-demo.mjs --purge-only    # purge dry run only
//   node scripts/seed-demo.mjs --yes           # purge + seed (destructive)
//   node scripts/seed-demo.mjs --purge-only --yes
//
// Keep-set (non-negotiable): every public.super_admins id, every auth."user"
// with emailVerified = true that is NOT on a reserved test domain
// (@demo.joblinked.test, @joblinked.test, @joblinked.site, @joblinked-spike.test),
// and jarvit@email.com. Demo accounts are @demo.joblinked.test, which is also
// the purge marker. Shared password: Demo1234! (one bcrypt(10) hash per run).
//
// Approved amendment (2026-11-28, operator): the auth migration marked the
// 152 @joblinked-spike.test load-test identities and the @joblinked.test smoke
// accounts verified, so the literal rule 2 would keep them and the purge would
// delete nothing. Those reserved test domains are excluded from rule 2;
// super-admins (including smoke.admin / bench.admin) are still kept by rule 1,
// and jarvit@email.com by rule 3.
//
// 2FA note: the 2FA-all-roles plan is approved but unimplemented today. Seeded
// rows carry no auth.twoFactor rows. If 2FA lands before the presentation,
// re-run the sign-in smoke tests against the new flow before demo day.
//
// Résumés do not exist system-wide (ADR-062 purge, migration 023 applied
// 2026-11-28). This script references no résumé tables or files.
//
// ponytail: barangay/industry/vocabulary lists mirror src/shared/constants.js
// and db/seed.sql; import them once constants.js stops importing lucide-react.

import bcrypt from 'bcrypt';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, '..');

// Same env contract as the other server scripts: server/.env, shell wins.
try {
  for (const line of fs.readFileSync(path.join(SERVER_DIR, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]+)=(.*)$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
} catch { /* env may come from the shell */ }
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required (server/.env or the shell).');
  process.exit(1);
}

const argv = new Set(process.argv.slice(2));
const YES = argv.has('--yes');
const PURGE_ONLY = argv.has('--purge-only');
const DRY = !YES;

const DEMO_DOMAIN = '@demo.joblinked.test';
const PASSWORD = 'Demo1234!';
const PROVINCE = 'Bulacan';
const MUNICIPALITY = 'Santa Maria';
const POSTAL = '3022';
const DAY = 86400000;
const NOW = Date.now();

const BARANGAYS = [
  'Bagbaguin', 'Balasing', 'Buenavista', 'Bulac', 'Camangyanan', 'Catmon',
  'Cay Pombo', 'Caysio', 'Guyong', 'Lalakhan', 'Mag-asawang Sapa',
  'Mahabang Parang', 'Manggahan', 'Parada', 'Poblacion', 'Pulong Buhangin',
  'San Gabriel', 'San Jose Patag', 'San Vicente', 'Santa Clara', 'Santa Cruz',
  'Silangan', 'Tabing Bakod', 'Tumana',
];

const INDUSTRIES = [
  'Agriculture', 'Banking & Finance', 'Construction', 'Education', 'Food & Beverage',
  'Healthcare', 'Hospitality / Tourism', 'Information Technology', 'IT',
  'Logistics / Transport', 'Manufacturing', 'Retail', 'Security Services',
  'Utilities', 'Other',
];

const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contractual', 'Seasonal', 'Casual', 'Job Order', 'Project-based', 'Internship'];
const EMPLOYMENT_STATUSES = ['Employed', 'Unemployed', 'Underemployed', 'Fresh Graduate', 'Student'];
const EDUCATION_LEVELS = ['Elementary', 'High School', 'Senior High School', 'Vocational', 'College', 'Post-Graduate'];
const JOB_TAGS = ['Urgent Hiring', 'Fresh Grad Friendly', 'No Experience Needed', 'Training Provided', 'Career Growth', 'Flexible Schedule', 'Day Shift'];

const FIRST_NAMES = [
  'Maria', 'Jose', 'Ana', 'Carlo', 'Liza', 'Mark', 'Jenny', 'Paolo', 'Grace', 'Daniel',
  'Kristine', 'Miguel', 'Angelica', 'Rafael', 'Nicole', 'Antonio', 'Sophia', 'Gabriel',
  'Isabel', 'Francis', 'Carmela', 'Reynaldo', 'Bea', 'Joel', 'Trisha', 'Arnel', 'Mica',
  'Dennis', 'Joy', 'Eduardo',
];
const MIDDLE_NAMES = ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Garcia', 'Mendoza', 'Dela Cruz', 'Ramos', 'Aquino', 'Villanueva', 'Castillo', 'Navarro', 'Domingo', 'Salazar', 'Pascual'];
const LAST_NAMES = ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Garcia', 'Mendoza', 'Dela Cruz', 'Ramos', 'Aquino', 'Villanueva', 'Castillo', 'Navarro', 'Domingo', 'Salazar', 'Pascual', 'Fernandez', 'Flores', 'Rivera', 'Gonzales', 'Mercado'];
const STREETS = ['Rizal Street', 'Quirino Boulevard', 'Del Pilar Street', 'Magsaysay Street', 'Bonifacio Street', 'Luna Street', 'Aguinaldo Street', 'Plaza Avenue', 'National Highway', 'Coastal Road'];
const SUBDIVISIONS = ['Mabuhay Village', 'Sunrise Subdivision', 'Greenfields Homes', 'Santa Maria Heights', 'Riverside Village', 'Camella Homes', 'Palm Meadows', 'Balite Park'];
const SCHOOLS = ['Santa Maria National High School', 'Bulacan State University', 'Santa Maria Polytechnic College', 'Don Mariano Marcos State University', 'Bulacan Colleges', 'Northern Luzon Institute', 'Poblacion Central School', 'Balasing National High School'];
const INDUSTRY_BRANDS = {
  Agriculture: ['Mango Tree Agri Supply', 'Santa Maria Growers', 'Bulacan Harvest Trading'],
  'Banking & Finance': ['Bulacan Community Bank', 'Santa Maria Credit Union', 'Northern Luzon Finance'],
  Construction: ['Solid Build Construction', 'Bulacan Builders', 'Santa Maria Engineering Works'],
  Education: ['Bright Minds Learning Center', 'Santa Maria Tutorial Hub', 'Bulacan Skills Institute'],
  'Food & Beverage': ['Sunrise Foods', 'Merienda Corner', 'Bulacan Kitchen Works'],
  Healthcare: ['Mabini Medical Services', 'Santa Maria Care Clinic', 'Bulacan Health Partners'],
  'Hospitality / Tourism': ['Riverside Travel Agency', 'Santa Maria Hospitality Group', 'Bulacan Stay Inn'],
  'Information Technology': ['Metro Print & Tech', 'Santa Maria Digital Solutions', 'Bulacan IT Services'],
  IT: ['ByteWorks IT Solutions', 'Poblacion Tech Hub', 'Bulacan Computer Services'],
  'Logistics / Transport': ['Poblacion Logistics', 'Santa Maria Freight Services', 'Bulacan Movers'],
  Manufacturing: ['Metro Printing Press', 'Santa Maria Manufacturing', 'Bulacan Industrial Works'],
  Retail: ['Mango Tree Pharmacy', 'Santa Maria Retail Group', 'Bulacan Mart'],
  'Security Services': ['Bright Security Services', 'Santa Maria Guard Force', 'Bulacan Protective Services'],
  Utilities: ['Santa Maria Water Services', 'Bulacan Power Solutions', 'Caysio Utilities'],
  Other: ['North Star Laundry Services', 'Santa Maria General Services', 'Bulacan Multi-Services'],
};

// 15 job_field values -> titles + the 60-skill vocabulary (db/seed.sql).
const FIELD_VOCAB = {
  'Administrative & Office': {
    titles: ['Administrative Assistant', 'Office Clerk', 'Records Clerk', 'Front Desk Officer'],
    skills: ['MS Excel', 'Data Entry', 'MS Word', 'Typing', 'Filing', 'Scheduling', 'Report Writing', 'Computer Literacy'],
  },
  'Sales & Retail': {
    titles: ['Sales Associate', 'Retail Clerk', 'Cashier', 'Store Supervisor'],
    skills: ['Sales', 'Customer Service', 'Cashiering', 'POS Operation', 'Merchandising', 'Stocking', 'Inventory'],
  },
  'Food & Beverage': {
    titles: ['Service Crew', 'Kitchen Staff', 'Cashier', 'Barista', 'Branch Supervisor'],
    skills: ['Cooking', 'Cashiering', 'Customer Service', 'Food Preparation', 'Food Safety', 'Serving', 'Barista Skills'],
  },
  'Production & Manufacturing': {
    titles: ['Production Worker', 'Machine Operator', 'Quality Inspector', 'Assembler'],
    skills: ['Machine Operation', 'Assembly', 'Quality Control', 'Packing', 'Soldering', 'Sewing'],
  },
  Construction: {
    titles: ['Construction Worker', 'Mason', 'Carpenter', 'Painter', 'Site Helper'],
    skills: ['Masonry', 'Carpentry', 'Painting', 'Plumbing', 'Welding'],
  },
  'Logistics & Delivery': {
    titles: ['Delivery Driver', 'Warehouse Associate', 'Dispatcher', 'Order Picker'],
    skills: ['Driving', 'Delivery', 'Route Planning', 'Order Picking', 'Packing', 'Inventory', 'Forklift Operation'],
  },
  'Customer Service': {
    titles: ['Customer Service Representative', 'Front Desk Officer', 'Call Center Agent'],
    skills: ['Customer Service', 'Communication', 'Phone Handling', 'Problem Solving', 'Time Management'],
  },
  Healthcare: {
    titles: ['Staff Nurse', 'Nursing Aide', 'Caregiver', 'Medical Records Clerk'],
    skills: ['Patient Care', 'Caregiving', 'First Aid', 'Front Desk', 'Attention to Detail'],
  },
  Education: {
    titles: ['Tutor', 'Teaching Aide', 'Preschool Teacher'],
    skills: ['Teaching', 'Communication', 'Computer Literacy', 'Scheduling'],
  },
  'Information Technology': {
    titles: ['IT Support Staff', 'Computer Technician', 'Data Encoder'],
    skills: ['Troubleshooting', 'Computer Literacy', 'Data Entry', 'MS Excel'],
  },
  'Finance & Accounting': {
    titles: ['Accounting Clerk', 'Bookkeeper', 'Billing Clerk'],
    skills: ['Bookkeeping', 'Billing', 'MS Excel', 'Attention to Detail', 'Report Writing'],
  },
  'Human Resources': {
    titles: ['HR Assistant', 'Recruitment Assistant', 'Payroll Clerk'],
    skills: ['Recruitment', 'MS Excel', 'Communication', 'Filing', 'Scheduling'],
  },
  Engineering: {
    titles: ['Civil Engineering Assistant', 'Electrical Technician', 'Quality Engineer'],
    skills: ['Electrical Wiring', 'Quality Control', 'Problem Solving', 'Report Writing'],
  },
  'Maintenance & Repair': {
    titles: ['Maintenance Technician', 'Aircon Technician', 'Utility Worker'],
    skills: ['Air Conditioning Repair', 'Electrical Wiring', 'Plumbing', 'Troubleshooting', 'Cleaning'],
  },
  'Security Services': {
    titles: ['Security Guard', 'Security Officer', 'Gate Guard'],
    skills: ['Security Guarding', 'Attention to Detail', 'Communication', 'First Aid'],
  },
};

const INDUSTRY_FIELD = {
  Agriculture: 'Production & Manufacturing',
  'Banking & Finance': 'Finance & Accounting',
  Construction: 'Construction',
  Education: 'Education',
  'Food & Beverage': 'Food & Beverage',
  Healthcare: 'Healthcare',
  'Hospitality / Tourism': 'Food & Beverage',
  'Information Technology': 'Information Technology',
  IT: 'Information Technology',
  'Logistics / Transport': 'Logistics & Delivery',
  Manufacturing: 'Production & Manufacturing',
  Retail: 'Sales & Retail',
  'Security Services': 'Security Services',
  Utilities: 'Maintenance & Repair',
  Other: 'Administrative & Office',
};

const BENEFITS = ['Health insurance', 'Paid leave', '13th month pay', 'Training provided', 'Meal allowance', 'Transportation allowance', 'Performance bonus', 'Career growth opportunities'];

// Presentation accounts: one per role, on the reserved @joblinked.site domain.
// They sit outside the @demo.joblinked.test marker so the bulk verification
// totals below are unchanged. Rule 2 recreates @joblinked.site accounts, but
// rule 1 still keeps every super_admins id, so seedPresentationAccounts()
// deletes its own three emails before inserting — a re-run never collides.
const PRESENTATION_DOMAIN = '@joblinked.site';
const PRESENTATION_EMAILS = [
  `superadmin${PRESENTATION_DOMAIN}`,
  `employer${PRESENTATION_DOMAIN}`,
  `juan.delacruz${PRESENTATION_DOMAIN}`,
];
// First-cut identities on @joblinked.test. Deleted on every run: rule 1 keeps
// every super_admins id, so the retired super-admin would otherwise linger.
const RETIRED_PRESENTATION_EMAILS = [
  'superadmin@joblinked.test',
  'hr@joblinked.test',
  'juan.delacruz@joblinked.test',
];

// 10 published IT posts for TechBridge IT Solutions. Skills are canonical
// 'skill' vocabulary values (db/seed.sql); tech keywords live in tags.
const PRESENTATION_JOBS = [
  {
    title: 'Software Developer',
    summary: 'You will design, build, and maintain the web applications and internal tools that power our clients\' daily operations.',
    requirement: "Bachelor's degree in Computer Science, Information Technology, or a related field; 2 years of experience building web applications with JavaScript and SQL; strong problem-solving skills.",
    skills: ['Problem Solving', 'Attention to Detail', 'Teamwork', 'Troubleshooting', 'Computer Literacy'],
    tags: ['react', 'node.js', 'javascript', 'sql', 'urgent hiring'],
    vacancies: 3, salaryMin: 45000, salaryMax: 75000, workArrangement: 'Hybrid',
    publishedDaysAgo: 0, deadlineDays: 21,
  },
  {
    title: 'Web Developer',
    summary: 'You will turn design mockups into responsive, accessible pages and keep our client websites fast and secure.',
    requirement: "Bachelor's degree in Information Technology or a related field; 1 year of experience with HTML, CSS, and JavaScript; familiarity with React is a plus.",
    skills: ['Communication', 'Teamwork', 'Attention to Detail', 'Problem Solving', 'Time Management'],
    tags: ['html', 'css', 'javascript', 'react', 'flexible schedule'],
    vacancies: 2, salaryMin: 35000, salaryMax: 60000, workArrangement: 'Hybrid',
    publishedDaysAgo: 1, deadlineDays: 18,
  },
  {
    title: 'IT Support Specialist',
    summary: 'You will be the first point of contact for staff and client technical issues, resolving hardware, software, and network tickets.',
    requirement: 'Vocational or college degree in Information Technology; 1 year of helpdesk experience; working knowledge of Windows and basic networking.',
    skills: ['Troubleshooting', 'Computer Literacy', 'Communication', 'Customer Service'],
    tags: ['windows', 'networking', 'helpdesk', 'fresh grad friendly'],
    vacancies: 3, salaryMin: 25000, salaryMax: 35000, workArrangement: 'On-site',
    publishedDaysAgo: 2, deadlineDays: 14,
  },
  {
    title: 'Network Administrator',
    summary: 'You will install, monitor, and secure the routers, switches, and VPN links that connect our offices and client sites.',
    requirement: "Bachelor's degree in Information Technology; 2 years of network administration experience; hands-on knowledge of TCP/IP, firewalls, and Cisco equipment.",
    skills: ['Troubleshooting', 'Problem Solving', 'Attention to Detail', 'Report Writing'],
    tags: ['cisco', 'tcp/ip', 'vpn', 'firewall'],
    vacancies: 2, salaryMin: 35000, salaryMax: 55000, workArrangement: 'On-site',
    publishedDaysAgo: 3, deadlineDays: 22,
  },
  {
    title: 'QA Tester',
    summary: 'You will write and run test cases, log defects, and work closely with developers to ship reliable releases.',
    requirement: "Bachelor's degree in Information Technology or a related field; 1 year of software testing experience; working knowledge of manual testing and defect tracking.",
    skills: ['Attention to Detail', 'Problem Solving', 'Report Writing', 'Computer Literacy'],
    tags: ['manual testing', 'selenium', 'test cases', 'attention to detail'],
    vacancies: 3, salaryMin: 30000, salaryMax: 45000, workArrangement: 'Remote / Work from home',
    publishedDaysAgo: 4, deadlineDays: 25,
  },
  {
    title: 'Database Administrator',
    summary: 'You will keep our PostgreSQL databases fast, backed up, and available around the clock.',
    requirement: "Bachelor's degree in Computer Science or Information Technology; 2 years of database administration experience; strong SQL and performance-tuning skills.",
    skills: ['Data Entry', 'MS Excel', 'Attention to Detail', 'Problem Solving'],
    tags: ['postgresql', 'sql', 'backup and recovery', 'performance tuning'],
    vacancies: 1, salaryMin: 45000, salaryMax: 70000, workArrangement: 'Hybrid',
    publishedDaysAgo: 5, deadlineDays: 28,
  },
  {
    title: 'Cybersecurity Analyst',
    summary: 'You will monitor security alerts, investigate incidents, and harden our systems against evolving threats.',
    requirement: "Bachelor's degree in Information Technology or Cybersecurity; 2 years of security operations experience; familiarity with SIEM tools and vulnerability assessment.",
    skills: ['Attention to Detail', 'Problem Solving', 'Report Writing', 'Time Management'],
    tags: ['siem', 'incident response', 'vulnerability assessment', 'firewall'],
    vacancies: 2, salaryMin: 50000, salaryMax: 80000, workArrangement: 'Hybrid',
    publishedDaysAgo: 6, deadlineDays: 30,
  },
  {
    title: 'UI/UX Designer',
    summary: 'You will research user needs, design wireframes and prototypes, and refine the interfaces our clients rely on.',
    requirement: "Bachelor's degree in Design, Information Technology, or a related field; 1 year of UI/UX design experience; a portfolio and working knowledge of Figma.",
    skills: ['Communication', 'Problem Solving', 'Attention to Detail', 'Time Management'],
    tags: ['figma', 'wireframes', 'prototyping', 'design systems'],
    vacancies: 2, salaryMin: 35000, salaryMax: 60000, workArrangement: 'Hybrid',
    publishedDaysAgo: 7, deadlineDays: 35,
  },
  {
    title: 'Systems Analyst',
    summary: 'You will gather business requirements, map processes, and translate them into clear technical specifications for the development team.',
    requirement: "Bachelor's degree in Information Technology, Computer Science, or Business; 2 years of systems analysis experience; strong documentation and SQL skills.",
    skills: ['Report Writing', 'Problem Solving', 'Communication', 'MS Excel'],
    tags: ['business analysis', 'sql', 'documentation', 'process mapping'],
    vacancies: 1, salaryMin: 40000, salaryMax: 65000, workArrangement: 'On-site',
    publishedDaysAgo: 8, deadlineDays: 40,
  },
  {
    title: 'DevOps Engineer',
    summary: 'You will automate builds and deployments, manage cloud infrastructure, and keep our release pipeline reliable.',
    requirement: "Bachelor's degree in Computer Science or Information Technology; 3 years of DevOps or systems engineering experience; hands-on knowledge of Docker, Kubernetes, and CI/CD.",
    skills: ['Troubleshooting', 'Time Management', 'Problem Solving', 'Computer Literacy'],
    tags: ['docker', 'kubernetes', 'ci/cd', 'aws', 'linux'],
    vacancies: 3, salaryMin: 60000, salaryMax: 90000, workArrangement: 'Remote / Work from home',
    publishedDaysAgo: 10, deadlineDays: 45,
  },
];

// Deterministic PRNG so a rerun produces the same shape (not the same ids).
let rng = 0x5eed2026;
const rnd = () => {
  rng = (rng * 1664525 + 1013904223) >>> 0;
  return rng / 0x100000000;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const int = (min, max) => min + Math.floor(rnd() * (max - min + 1));
const pad2 = (n) => String(n).padStart(2, '0');
const slug = (s) => s.toLowerCase().replace(/\s+/g, '-');
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const phone = () => `+639${String(int(100000000, 999999999))}`;

function pickUnique(arr, n) {
  const pool = [...arr];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  return out;
}

const KEEP_SQL = `(
  select id from public.super_admins
  union
  select id from auth."user"
   where "emailVerified" = true
     and email not ilike '%${DEMO_DOMAIN}'
     and email not ilike '%@joblinked.site'
     and email not ilike '%@joblinked-spike.test'
     and email not ilike '%@joblinked.test'
  union
  select id from auth."user" where lower(email) = 'jarvit@email.com'
)`;

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 4,
  connectionTimeoutMillis: 10000,
});

const MAX_PARAMS = 5000;

async function batchInsert(client, table, rows) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  for (const row of rows) {
    if (Object.keys(row).length !== cols.length) throw new Error(`batchInsert(${table}): inconsistent row shape`);
  }
  const perRow = cols.length;
  const chunk = Math.max(1, Math.floor(MAX_PARAMS / perRow));
  for (let start = 0; start < rows.length; start += chunk) {
    const slice = rows.slice(start, start + chunk);
    const values = [];
    const holes = [];
    slice.forEach((row, r) => {
      holes.push(`(${cols.map((_, c) => `$${r * perRow + c + 1}`).join(', ')})`);
      for (const c of cols) values.push(row[c]);
    });
    await client.query(
      `insert into ${table} (${cols.map((c) => `"${c}"`).join(', ')}) values ${holes.join(', ')}`,
      values,
    );
  }
}

function createSink() {
  const byTable = new Map();
  return {
    add(table, row) {
      if (!byTable.has(table)) byTable.set(table, []);
      byTable.get(table).push(row);
      return row;
    },
    async flush(client) {
      const order = [
        'auth."user"', 'auth."account"', 'public.super_admins',
        'public.employers', 'public.employer_accreditations',
        'public.job_seekers', 'public.education', 'public.work_experience',
        'public.job_vacancies', 'public.job_status_history',
        'public.job_applications', 'public.application_status_history',
        'public.notifications', 'public.employer_documents',
      ];
      for (const table of order) {
        const rows = byTable.get(table);
        if (rows?.length) await batchInsert(client, table, rows);
      }
    },
  };
}

async function resolveKeepSet(client) {
  const { rows: authRows } = await client.query(
    `select u.id, u.email, u.role, u."emailVerified"
       from auth."user" u where u.id in ${KEEP_SQL}
      order by lower(u.email)`,
  );
  const { rows: adminOnly } = await client.query(
    `select s.id, s.email, s.full_name
       from public.super_admins s
      where not exists (select 1 from auth."user" u where u.id = s.id)
      order by lower(s.email)`,
  );
  const ids = new Set(authRows.map((r) => r.id));
  for (const r of adminOnly) ids.add(r.id);
  return { authRows, adminOnly, ids, count: ids.size };
}

async function purgeCounts(client) {
  const tables = [
    ['notifications', 'user_id'],
    ['audit_logs', null],
    ['profile_images', 'owner_id'],
    ['user_preferences', 'user_id'],
    ['admin_invites', 'user_id'],
    ['pending_signups', 'user_id'],
    ['job_seekers', 'id'],
    ['employers', 'id'],
    ['auth."user"', 'id'],
  ];
  const out = {};
  for (const [table, col] of tables) {
    const where = col ? `where ${col} not in ${KEEP_SQL}` : '';
    const { rows } = await client.query(`select count(*)::int as n from ${table} ${where}`);
    out[table] = rows[0].n;
  }
  const cascades = {
    job_vacancies: `select count(*)::int as n from public.job_vacancies where company_id in (select id from public.employers where id not in ${KEEP_SQL})`,
    job_applications: `select count(*)::int as n from public.job_applications
      where job_id in (select id from public.job_vacancies where company_id in (select id from public.employers where id not in ${KEEP_SQL}))
         or seeker_id in (select id from public.job_seekers where id not in ${KEEP_SQL})`,
    education: `select count(*)::int as n from public.education where seeker_id not in ${KEEP_SQL}`,
    work_experience: `select count(*)::int as n from public.work_experience where seeker_id not in ${KEEP_SQL}`,
    employment_history: `select count(*)::int as n from public.employment_history where seeker_id not in ${KEEP_SQL}`,
    employer_accreditations: `select count(*)::int as n from public.employer_accreditations where company_id in (select id from public.employers where id not in ${KEEP_SQL})`,
    employer_documents: `select count(*)::int as n from public.employer_documents where company_id in (select id from public.employers where id not in ${KEEP_SQL})`,
    saved_jobs: `select count(*)::int as n from public.saved_jobs where seeker_id not in ${KEEP_SQL}`,
  };
  for (const [name, sql] of Object.entries(cascades)) {
    const { rows } = await client.query(sql);
    out[name] = rows[0].n;
  }
  return out;
}

function printKeep(keep) {
  console.log(`\n== Keep set: ${keep.count} account(s) ==`);
  for (const r of keep.authRows) {
    console.log(`  ${r.email}  role=${r.role ?? '(none)'} verified=${r.emailVerified}`);
  }
  for (const r of keep.adminOnly) {
    console.log(`  ${r.email ?? r.full_name}  [super-admin, no auth row]`);
  }
  const demoKept = [...keep.authRows, ...keep.adminOnly].filter((r) => String(r.email || '').endsWith(DEMO_DOMAIN));
  if (demoKept.length) console.log(`  WARNING: ${demoKept.length} demo-domain row(s) in keep set`);
  const testDomainKept = keep.authRows.filter((r) => /@(joblinked-spike|joblinked)\.(test|site)$/i.test(String(r.email || '')));
  if (testDomainKept.length) {
    console.log(`  NOTE: ${testDomainKept.length} reserved test-domain account(s) kept by the super-admin rule`);
  }
}

function printCounts(counts) {
  console.log('\n== Would delete ==');
  const direct = ['notifications', 'audit_logs', 'profile_images', 'user_preferences', 'admin_invites', 'pending_signups', 'job_seekers', 'employers', 'auth."user"'];
  for (const t of direct) console.log(`  ${t.padEnd(22)} ${counts[t] ?? 0}`);
  console.log('  -- rows removed by cascade --');
  for (const t of ['job_vacancies', 'job_applications', 'education', 'work_experience', 'employment_history', 'employer_accreditations', 'employer_documents', 'saved_jobs']) {
    console.log(`  ${t.padEnd(22)} ${counts[t] ?? 0}`);
  }
}

async function purge(client) {
  const deleted = {};
  const tables = [
    ['notifications', 'user_id'],
    ['profile_images', 'owner_id'],
    ['user_preferences', 'user_id'],
    ['admin_invites', 'user_id'],
    ['pending_signups', 'user_id'],
    ['job_seekers', 'id'],
    ['employers', 'id'],
    ['auth."user"', 'id'],
  ];
  for (const [table, col] of tables) {
    const { rowCount } = await client.query(`delete from ${table} where ${col} not in ${KEEP_SQL}`);
    deleted[table] = rowCount;
  }
  const { rowCount: auditRows } = await client.query('delete from public.audit_logs');
  deleted.audit_logs = auditRows;
  return deleted;
}

async function remainingCounts(client) {
  const { rows } = await client.query(`
    select
      (select count(*)::int from auth."user") as auth_users,
      (select count(*)::int from public.super_admins) as super_admins,
      (select count(*)::int from public.employers) as employers,
      (select count(*)::int from public.job_seekers) as seekers,
      (select count(*)::int from public.job_vacancies) as jobs,
      (select count(*)::int from public.job_applications) as applications,
      (select count(*)::int from public.notifications) as notifications,
      (select count(*)::int from public.audit_logs) as audit_logs,
      (select count(*)::int from public.employers where email like '%${DEMO_DOMAIN}') as demo_employers,
      (select count(*)::int from public.job_seekers where email like '%${DEMO_DOMAIN}') as demo_seekers,
      (select count(*)::int from auth."user" where email like '%${DEMO_DOMAIN}') as demo_auth_users
  `);
  return rows[0];
}

function printRemaining(r) {
  console.log('\n== After purge ==');
  console.log(`  auth users ${r.auth_users}  super admins ${r.super_admins}  employers ${r.employers}  seekers ${r.seekers}  jobs ${r.jobs}  applications ${r.applications}`);
  console.log(`  notifications ${r.notifications}  audit logs ${r.audit_logs}`);
  console.log(`  demo rows left: auth ${r.demo_auth_users}  employers ${r.demo_employers}  seekers ${r.demo_seekers}`);
}

function printSeedPlan() {
  console.log('\n== Would seed ==');
  console.log(`  24 barangays x (5 employers x 10 jobs + 50 seekers) = 120 employers / 1,200 jobs / 1,200 seekers / 400 applications`);
  console.log('  plus 1 moderation employer (pending accreditation), 4 pending jobs, 1 pending document');
  console.log('  shared password: Demo1234!  |  emails: @demo.joblinked.test');
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

function seedAuthAccount(sink, hash, { id, name, email, role }) {
  const now = new Date(NOW - int(20, 60) * DAY);
  sink.add('auth."user"', {
    id, name, email, emailVerified: true, role, createdAt: now, updatedAt: now,
  });
  sink.add('auth."account"', {
    id: randomUUID(), accountId: id, providerId: 'credential', userId: id,
    password: hash, createdAt: now, updatedAt: now,
  });
  return now;
}

function fullName(first, middle, last, suffix = '') {
  return [first, middle, last, suffix].filter(Boolean).join(' ');
}

function seedEmployer(sink, hash, barangay, n, industry, adminId) {
  const id = randomUUID();
  const first = pick(FIRST_NAMES);
  const middle = pick(MIDDLE_NAMES);
  const last = pick(LAST_NAMES);
  const name = fullName(first, middle, last);
  const email = `employer.${slug(barangay)}.${pad2(n)}${DEMO_DOMAIN}`;
  const createdAt = new Date(NOW - int(25, 60) * DAY);
  const companyName = `${pick(INDUSTRY_BRANDS[industry])} ${barangay}`;

  seedAuthAccount(sink, hash, { id, name, email, role: 'employer' });
  sink.add('public.employers', {
    id,
    first_name: first, middle_name: middle, last_name: last, suffix: '', full_name: name,
    email, phone: phone(),
    company_name: companyName,
    company_email: email,
    industry,
    house_number_unit: String(int(1, 120)),
    street_address: pick(STREETS),
    subdivision_building: pick(SUBDIVISIONS),
    barangay_district: barangay,
    city_municipality: MUNICIPALITY,
    province_state: PROVINCE,
    postal_code: POSTAL,
    country: 'Philippines',
    representative_email: email,
    representative_position: pick(['Owner', 'Manager', 'HR Officer', 'Operations Head']),
    representative_phone: phone(),
    website: null,
    description: `${companyName} is a ${industry.toLowerCase()} business serving ${barangay}, ${MUNICIPALITY}, ${PROVINCE}.`,
    logo_path: null,
    accreditation_status: null,
    accreditation_remarks: null,
    terms_accepted_at: createdAt,
    terms_version: null,
    status: 'active',
    custom_role_id: null,
    created_at: createdAt,
    updated_at: createdAt,
    name_changed_at: null,
  });
  const accreditationId = randomUUID();
  sink.add('public.employer_accreditations', {
    id: accreditationId,
    company_id: id,
    status: 'approved',
    remarks: null,
    decided_by: adminId,
    submitted_at: new Date(createdAt.getTime() + DAY),
    decided_at: new Date(createdAt.getTime() + 2 * DAY),
  });
  return { id, name, email, companyName, barangay, industry, field: INDUSTRY_FIELD[industry], createdAt, accreditationId };
}

function jobCopy(employer, title, barangay, vacancies, skills) {
  const field = employer.field;
  return {
    description: `${employer.companyName} is looking for ${vacancies} ${title}${vacancies > 1 ? 's' : ''} to join our team in ${barangay}, ${MUNICIPALITY}, ${PROVINCE}. You will help deliver reliable ${field.toLowerCase()} services to our customers.`,
    requirements: `At least a ${pick(['high school', 'senior high school', 'vocational', 'college'])} education; ${pick(['no experience required', '1 year of related experience', '2 years of related experience'])}; ${skills.slice(0, 3).join(', ')}.`,
    benefits: pickUnique(BENEFITS, 4).join('\n'),
    instructions: 'Apply through JobLinked. Shortlisted applicants will be contacted for an interview.',
  };
}

function seedJob(sink, employer, n, options = {}) {
  const id = randomUUID();
  const barangay = employer.barangay;
  const vocab = FIELD_VOCAB[employer.field];
  const title = options.title ?? pick(vocab.titles);
  const skills = options.skills ?? pickUnique(vocab.skills, int(3, 5));
  const vacancies = options.vacancies ?? int(1, 10);
  const salaryMin = options.salaryMin ?? int(16000, 40000);
  const salaryMax = options.salaryMax ?? Math.min(60000, salaryMin + int(3000, 20000));
  const status = options.status ?? 'published';
  const expired = status === 'published' && Boolean(options.expired);
  const createdAtMs = options.createdAtMs ?? (expired
    ? NOW - int(25, 40) * DAY
    : NOW - int(1, 13) * DAY - int(0, 23) * 3600000);
  const publishedAtMs = createdAtMs + 2 * 3600000;
  const closedAtMs = status === 'closed' ? Math.min(NOW - 3600000, publishedAtMs + int(1, 4) * DAY) : null;
  const deadlineMs = options.deadlineMs ?? (expired ? NOW - int(1, 10) * DAY : NOW + int(7, 60) * DAY);
  const copy = options.copy ?? jobCopy(employer, title, barangay, vacancies, skills);

  sink.add('public.job_vacancies', {
    id,
    company_id: employer.id,
    title,
    field: employer.field,
    office: pick(['Head Office', 'Branch Office', employer.companyName]),
    location: barangay,
    employment_type: options.employmentType ?? pick(EMPLOYMENT_TYPES),
    work_arrangement: options.workArrangement ?? pick(['On-site', 'On-site', 'On-site', 'Hybrid', 'Remote / Work from home']),
    salary_min: salaryMin,
    salary_max: salaryMax,
    description: copy.description,
    requirements: copy.requirements,
    benefits: copy.benefits,
    vacancies,
    deadline: isoDay(deadlineMs),
    instructions: copy.instructions,
    tags: options.tags ?? pickUnique(JOB_TAGS, int(1, 3)).map((t) => t.toLowerCase()),
    skills,
    status,
    remarks: null,
    created_at: new Date(createdAtMs),
    updated_at: new Date(closedAtMs || (status === 'pending' ? createdAtMs + 2 * 3600000 : publishedAtMs)),
    published_at: status === 'pending' ? null : new Date(publishedAtMs),
    closed_at: closedAtMs ? new Date(closedAtMs) : null,
    archived_at: null,
  });

  const history = [
    ['draft', createdAtMs, employer.id],
    ['pending', createdAtMs + 3600000, employer.id],
  ];
  if (status !== 'pending') {
    history.push(['approved', createdAtMs + 2 * 3600000, options.adminId]);
    history.push(['published', publishedAtMs, options.adminId]);
  }
  if (closedAtMs) history.push(['closed', closedAtMs, options.adminId]);
  for (const [s, at, by] of history) {
    sink.add('public.job_status_history', {
      job_id: id, status: s, remarks: null, changed_by: by, changed_at: new Date(at),
    });
  }
  return { id, employer, title, deadlineMs, status, publishedAt: new Date(publishedAtMs), n };
}

function seedSeeker(sink, hash, barangay, n) {
  const id = randomUUID();
  const first = pick(FIRST_NAMES);
  const middle = pick(MIDDLE_NAMES);
  const last = pick(LAST_NAMES);
  const name = fullName(first, middle, last);
  const email = `seeker.${slug(barangay)}.${pad2(n)}${DEMO_DOMAIN}`;
  const createdAt = new Date(NOW - int(15, 55) * DAY);
  const field = pick(Object.keys(FIELD_VOCAB));
  const vocab = FIELD_VOCAB[field];
  const preferredPosition = pick(vocab.titles);
  const skills = pickUnique(vocab.skills, int(4, 8));
  const birthYear = 2026 - int(18, 60);
  const birthdate = `${birthYear}-${pad2(int(1, 12))}-${pad2(int(1, 28))}`;
  const employmentStatus = pick(EMPLOYMENT_STATUSES);
  const level = pick(EDUCATION_LEVELS);
  const school = pick(SCHOOLS);
  const endYear = Math.min(2026, birthYear + 22);
  const startYear = endYear - 4;

  seedAuthAccount(sink, hash, { id, name, email, role: 'job-seeker' });
  sink.add('public.job_seekers', {
    id,
    first_name: first, middle_name: middle, last_name: last, suffix: '', full_name: name,
    email, phone: phone(),
    lot: String(int(1, 60)), block: String(int(1, 30)),
    house_number_unit: String(int(1, 200)),
    street_address: pick(STREETS),
    subdivision_building: pick(SUBDIVISIONS),
    barangay_district: barangay,
    city_municipality: MUNICIPALITY,
    province_state: PROVINCE,
    postal_code: POSTAL,
    country: 'Philippines',
    nationality: 'Filipino',
    birthdate,
    headline: `${employmentStatus === 'Fresh Graduate' ? 'Fresh graduate' : 'Experienced'} ${preferredPosition} based in ${barangay}`,
    education_summary: `${level} - ${school}`,
    experience_summary: employmentStatus === 'Fresh Graduate'
      ? 'Entry level; eager to learn and grow.'
      : `${int(1, 5)} year(s) of related experience.`,
    skills,
    employment_status: employmentStatus,
    preferred_position: preferredPosition,
    field,
    preferred_location: `${barangay}, ${MUNICIPALITY}, ${PROVINCE}`,
    status: 'active',
    terms_accepted_at: createdAt,
    terms_version: null,
    custom_role_id: null,
    created_at: createdAt,
    updated_at: createdAt,
    name_changed_at: null,
  });
  sink.add('public.education', {
    seeker_id: id, level, school, field,
    start_year: startYear, end_year: endYear,
  });
  if (n % 10 < 7) {
    const startYear = int(2010, 2024);
    const endYearWk = Math.min(2025, startYear + int(1, 3));
    const industries = Object.keys(INDUSTRY_BRANDS);
    sink.add('public.work_experience', {
      seeker_id: id,
      company: pick(INDUSTRY_BRANDS[pick(industries)]),
      position: pick(vocab.titles),
      start_date: `${startYear}-06-15`,
      end_date: `${endYearWk}-06-15`,
      description: `Handled ${pick(vocab.skills).toLowerCase()} duties in a ${field.toLowerCase()} role.`,
    });
  }
  return { id, name, email, barangay, field, createdAt, preferredTitle: preferredPosition };
}

function seedApplications(sink, employers, seekerByBarangay) {
  const statusMix = [
    ...Array(240).fill('Applied'),
    ...Array(60).fill('Under Review'),
    ...Array(40).fill('Interview'),
    ...Array(40).fill('Accepted'),
    ...Array(20).fill('Rejected'),
  ];
  for (let i = statusMix.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [statusMix[i], statusMix[j]] = [statusMix[j], statusMix[i]];
  }

  const used = new Set();
  let cursor = 0;
  let inserted = 0;
  for (const employer of employers) {
    const applicants = seekerByBarangay.get(employer.barangay) || [];
    const target = employer.index < 40 ? 4 : 3;
    let made = 0;
    for (const job of employer.jobs) {
      if (made >= target) break;
      if (job.status !== 'published' || job.deadlineMs < NOW) continue;
      const seeker = pick(applicants);
      const key = `${job.id}:${seeker.id}`;
      if (used.has(key)) continue;
      used.add(key);
      const status = statusMix[cursor++];
      const appliedAt = new Date(NOW - int(0, 13) * DAY - int(0, 23) * 3600000);
      const interviewAt = status === 'Interview' ? new Date(NOW + int(1, 10) * DAY) : null;
      const app = { id: randomUUID() };
      sink.add('public.job_applications', {
        id: app.id,
        job_id: job.id,
        seeker_id: seeker.id,
        status,
        employer_notes: null,
        interview_at: interviewAt,
        interview_instructions: status === 'Interview' ? 'Please bring a valid ID and arrive 15 minutes early at the branch.' : null,
        applied_at: appliedAt,
        updated_at: interviewAt || appliedAt,
      });
      if (status !== 'Applied') {
        sink.add('public.application_status_history', {
          application_id: app.id,
          status,
          remarks: status === 'Interview' ? 'Interview scheduled.' : null,
          changed_by: employer.id,
          changed_at: interviewAt || new Date(Math.min(NOW, appliedAt.getTime() + DAY)),
        });
      }
      made += 1;
      inserted += 1;
    }
  }
  return inserted;
}

function seedNotifications(sink, employers, seekers) {
  const rows = [];
  const sampleSeekers = seekers.slice(0, 10);
  const sampleEmployers = employers.slice(0, 10);
  for (const s of sampleSeekers) {
    rows.push({
      user_id: s.id, type: 'application',
      title: 'Application Under Review',
      message: `Your application for "${s.preferredTitle}" is now Under Review.`,
      link: '/job-seeker/applications',
      created_at: new Date(NOW - int(0, 6) * DAY),
    });
  }
  for (const e of sampleEmployers) {
    rows.push({
      user_id: e.id, type: 'application',
      title: 'New applicant',
      message: `A new applicant applied for ${e.jobs[0].title}.`,
      link: '/employer/applicants',
      created_at: new Date(NOW - int(0, 6) * DAY),
    });
  }
  for (const e of sampleEmployers) {
    rows.push({
      user_id: e.id, type: 'accreditation',
      title: 'Accreditation approved',
      message: 'Your accreditation has been approved.',
      link: '/employer/accreditation',
      created_at: new Date(NOW - int(7, 20) * DAY),
    });
  }
  for (const row of rows) sink.add('public.notifications', row);
  return rows.length;
}

function minimalPdf(lines) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const text = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${esc(l)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function seedModeration(sink, hash, adminId, uploadDir) {
  const barangay = 'Poblacion';
  const id = randomUUID();
  const email = `moderation.employer${DEMO_DOMAIN}`;
  const first = pick(FIRST_NAMES);
  const middle = pick(MIDDLE_NAMES);
  const last = pick(LAST_NAMES);
  const name = fullName(first, middle, last);
  const createdAt = new Date(NOW - 5 * DAY);
  const companyName = 'PESO Demo Review Co.';

  seedAuthAccount(sink, hash, { id, name, email, role: 'employer' });
  sink.add('public.employers', {
    id,
    first_name: first, middle_name: middle, last_name: last, suffix: '', full_name: name,
    email, phone: phone(),
    company_name: companyName,
    company_email: email,
    industry: 'Other',
    house_number_unit: String(int(1, 120)),
    street_address: pick(STREETS),
    subdivision_building: pick(SUBDIVISIONS),
    barangay_district: barangay,
    city_municipality: MUNICIPALITY,
    province_state: PROVINCE,
    postal_code: POSTAL,
    country: 'Philippines',
    representative_email: email,
    representative_position: 'Owner',
    representative_phone: phone(),
    website: null,
    description: `${companyName} is a general services business awaiting PESO accreditation.`,
    logo_path: null,
    accreditation_status: null,
    accreditation_remarks: null,
    terms_accepted_at: createdAt,
    terms_version: null,
    status: 'active',
    custom_role_id: null,
    created_at: createdAt,
    updated_at: createdAt,
    name_changed_at: null,
  });
  const accreditationId = randomUUID();
  sink.add('public.employer_accreditations', {
    id: accreditationId,
    company_id: id,
    status: 'pending',
    remarks: null,
    decided_by: null,
    submitted_at: new Date(createdAt.getTime() + DAY),
    decided_at: null,
  });

  const employer = {
    id, name, email, companyName, barangay, industry: 'Other',
    field: 'Administrative & Office', createdAt, accreditationId,
  };
  const jobs = [];
  for (let n = 1; n <= 3; n++) {
    jobs.push(seedJob(sink, employer, n, { status: 'pending', adminId }));
  }

  // File goes to <UPLOAD_DIR>/documents/<companyId>/<uuid>-business-permit.pdf;
  // employer_documents.file_path keeps the relative documents/<id>/<file> shape.
  const dir = path.join(uploadDir, 'documents', id);
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `${randomUUID()}-business-permit.pdf`;
  const abs = path.join(dir, fileName);
  fs.writeFileSync(abs, minimalPdf([
    'JOBLINKED - PESO SANTA MARIA',
    'Business Permit (demo document)',
    `Company: ${companyName}`,
    `Barangay: ${barangay}, ${MUNICIPALITY}, ${PROVINCE}`,
    'This file exists only for the presentation moderation demo.',
  ]));
  sink.add('public.employer_documents', {
    company_id: id,
    accreditation_id: accreditationId,
    doc_type: 'Business Permit',
    file_path: `documents/${id}/${fileName}`,
    file_name: 'business-permit.pdf',
    status: 'pending',
    remarks: null,
    uploaded_at: new Date(NOW - 2 * DAY),
    reviewed_by: null,
    reviewed_at: null,
  });

  return { id, employer, jobs, documentPath: abs };
}

async function ensureJarvit(client, sink, hash) {
  const { rows: authRows } = await client.query(
    'select id, name, email, role from auth."user" where lower(email) = $1',
    ['jarvit@email.com'],
  );
  let id = authRows[0]?.id;
  if (!id) {
    id = randomUUID();
    seedAuthAccount(sink, hash, {
      id, name: 'Jarvit Talavera Jerusalem Jr.', email: 'jarvit@email.com', role: 'job-seeker',
    });
  }
  const { rows: seekerRows } = await client.query('select id from public.job_seekers where id = $1', [id]);
  if (!seekerRows[0]) {
    const field = pick(Object.keys(FIELD_VOCAB));
    const skills = pickUnique(FIELD_VOCAB[field].skills, 6);
    sink.add('public.job_seekers', {
      id,
      first_name: 'Jarvit', middle_name: 'Talavera', last_name: 'Jerusalem', suffix: 'Jr.', full_name: 'Jarvit Talavera Jerusalem Jr.',
      email: 'jarvit@email.com', phone: phone(),
      lot: '12', block: '4',
      house_number_unit: '12',
      street_address: pick(STREETS),
      subdivision_building: pick(SUBDIVISIONS),
      barangay_district: 'Poblacion',
      city_municipality: MUNICIPALITY,
      province_state: PROVINCE,
      postal_code: POSTAL,
      country: 'Philippines',
      nationality: 'Filipino',
      birthdate: '1995-06-15',
      headline: 'Job seeker based in Poblacion',
      education_summary: 'College - Bulacan State University',
      experience_summary: 'Entry level; eager to learn and grow.',
      skills,
      employment_status: 'Unemployed',
      preferred_position: pick(FIELD_VOCAB[field].titles),
      field,
      preferred_location: `Poblacion, ${MUNICIPALITY}, ${PROVINCE}`,
      status: 'active',
      terms_accepted_at: new Date(),
      terms_version: null,
      custom_role_id: null,
      created_at: new Date(),
      updated_at: new Date(),
      name_changed_at: null,
    });
  }
  return id;
}

async function seedPresentationAccounts(client, sink, hash, decidedBy) {
  // Rule 1 keeps every super_admins id (even on a reserved domain), so a re-run
  // would collide on the presentation super-admin. Drop the current and retired
  // emails first; cascades take the employer's jobs and the seeker's
  // education/work history with them.
  const emails = [...PRESENTATION_EMAILS, ...RETIRED_PRESENTATION_EMAILS];
  await client.query('delete from public.employers where email = any($1::text[])', [emails]);
  await client.query('delete from public.job_seekers where email = any($1::text[])', [emails]);
  await client.query('delete from public.super_admins where email = any($1::text[])', [emails]);
  await client.query('delete from auth."user" where lower(email) = any($1::text[])', [emails]);

  // 1. Super admin — auth role must be super-admin: auth.js only grants the
  // super_admins row when the provider-side role agrees (ADR-056 decision 7).
  const adminId = randomUUID();
  const adminCreatedAt = new Date(NOW - 60 * DAY);
  seedAuthAccount(sink, hash, {
    id: adminId, name: 'Maria Santos Reyes', email: PRESENTATION_EMAILS[0], role: 'super-admin',
  });
  sink.add('public.super_admins', {
    id: adminId,
    first_name: 'Maria', middle_name: 'Santos', last_name: 'Reyes', suffix: '',
    full_name: 'Maria Santos Reyes',
    email: PRESENTATION_EMAILS[0],
    status: 'active',
    custom_role_id: null,
    created_at: adminCreatedAt,
    updated_at: adminCreatedAt,
  });

  // 2. Employer — accreditation approved; the trigger syncs
  // employers.accreditation_status. Employers has no lot/block columns, so the
  // address carries a digits-only house_number_unit instead.
  const employerId = randomUUID();
  const employerCreatedAt = new Date(NOW - 30 * DAY);
  const companyName = 'TechBridge IT Solutions';
  seedAuthAccount(sink, hash, {
    id: employerId, name: 'Carlos Mendoza', email: PRESENTATION_EMAILS[1], role: 'employer',
  });
  sink.add('public.employers', {
    id: employerId,
    first_name: 'Carlos', middle_name: '', last_name: 'Mendoza', suffix: '',
    full_name: 'Carlos Mendoza',
    email: PRESENTATION_EMAILS[1],
    phone: '+639171234567',
    company_name: companyName,
    company_email: 'careers@techbridge.test',
    industry: 'Information Technology',
    house_number_unit: '12',
    street_address: 'Rizal Street',
    subdivision_building: null,
    barangay_district: 'Poblacion',
    city_municipality: MUNICIPALITY,
    province_state: PROVINCE,
    postal_code: POSTAL,
    country: 'Philippines',
    representative_email: PRESENTATION_EMAILS[1],
    representative_position: 'HR Manager',
    representative_phone: '+639171234568',
    website: 'https://techbridge.test',
    description: `${companyName} is a Bulacan-based information technology company providing web development, managed IT support, and cloud services to small and medium businesses across Central Luzon. Our team of engineers and designers builds practical software that helps local companies grow. We invest in continuous training and a collaborative, family-friendly workplace.`,
    logo_path: null,
    accreditation_status: null,
    accreditation_remarks: null,
    terms_accepted_at: employerCreatedAt,
    terms_version: null,
    status: 'active',
    custom_role_id: null,
    created_at: employerCreatedAt,
    updated_at: employerCreatedAt,
    name_changed_at: null,
  });
  sink.add('public.employer_accreditations', {
    id: randomUUID(),
    company_id: employerId,
    status: 'approved',
    remarks: null,
    decided_by: decidedBy,
    submitted_at: new Date(employerCreatedAt.getTime() + DAY),
    decided_at: new Date(employerCreatedAt.getTime() + 2 * DAY),
  });

  const employer = {
    id: employerId, companyName, barangay: 'Poblacion',
    industry: 'Information Technology', field: 'Information Technology',
  };
  const jobs = PRESENTATION_JOBS.map((job, i) => seedJob(sink, employer, i + 1, {
    status: 'published',
    adminId: decidedBy,
    title: job.title,
    skills: job.skills,
    tags: job.tags,
    vacancies: job.vacancies,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
    employmentType: 'Full-time',
    workArrangement: job.workArrangement,
    createdAtMs: NOW - job.publishedDaysAgo * DAY - 4 * 3600000,
    deadlineMs: NOW + job.deadlineDays * DAY,
    copy: {
      description: `${companyName} is hiring a ${job.title} for our growing IT team in Poblacion, ${MUNICIPALITY}, ${PROVINCE}. ${job.summary}`,
      requirements: `${job.requirement} The role is ${job.workArrangement === 'Remote / Work from home' ? 'remote' : job.workArrangement.toLowerCase()}.`,
      benefits: pickUnique(BENEFITS, 4).join('\n'),
      instructions: 'Apply through JobLinked. Shortlisted applicants will be contacted for an interview.',
    },
  }));

  // 3. Jobseeker — every profileCompletion check in
  // src/features/job-seeker/Dashboard.jsx is filled to reach 100%.
  const seekerId = randomUUID();
  const seekerCreatedAt = new Date(NOW - 14 * DAY);
  seedAuthAccount(sink, hash, {
    id: seekerId, name: 'Juan Dela Cruz', email: PRESENTATION_EMAILS[2], role: 'job-seeker',
  });
  sink.add('public.job_seekers', {
    id: seekerId,
    first_name: 'Juan', middle_name: '', last_name: 'Dela Cruz', suffix: '',
    full_name: 'Juan Dela Cruz',
    email: PRESENTATION_EMAILS[2],
    phone: '+639181234567',
    lot: '7', block: '3',
    house_number_unit: '12',
    street_address: 'Rizal Street',
    subdivision_building: null,
    barangay_district: 'Poblacion',
    city_municipality: MUNICIPALITY,
    province_state: PROVINCE,
    postal_code: POSTAL,
    country: 'Philippines',
    nationality: 'Filipino',
    birthdate: '1996-03-14',
    headline: `Junior Web Developer with 2 years of experience building responsive web applications in ${PROVINCE}`,
    education_summary: 'College - Bulacan State University',
    experience_summary: '2 years as a Junior Web Developer at Digital Minds Solutions, building and maintaining client websites.',
    skills: ['Troubleshooting', 'Computer Literacy', 'Problem Solving', 'Teamwork', 'Communication', 'Attention to Detail', 'Time Management'],
    employment_status: 'Unemployed',
    preferred_position: 'Web Developer',
    field: 'Information Technology',
    preferred_location: `Poblacion, ${MUNICIPALITY}, ${PROVINCE}`,
    status: 'active',
    terms_accepted_at: seekerCreatedAt,
    terms_version: null,
    custom_role_id: null,
    created_at: seekerCreatedAt,
    updated_at: seekerCreatedAt,
    name_changed_at: null,
  });
  sink.add('public.education', {
    seeker_id: seekerId,
    level: 'College',
    school: 'Bulacan State University',
    field: 'Information Technology',
    start_year: 2016,
    end_year: 2020,
  });
  sink.add('public.work_experience', {
    seeker_id: seekerId,
    company: 'Digital Minds Solutions',
    position: 'Junior Web Developer',
    start_date: '2022-06-01',
    end_date: '2024-08-31',
    description: 'Built and maintained responsive client websites, fixed front-end bugs, and coordinated with designers to ship new landing pages.',
  });

  return { adminId, employerId, seekerId, jobs };
}

async function seed(client, hash) {
  const { rows: adminRows } = await client.query(
    `select id from public.super_admins
      where id in (select id from auth."user")
      order by email limit 1`,
  );
  if (!adminRows[0]) throw new Error('No super-admin with an auth row; cannot record decided_by');
  const adminId = adminRows[0].id;

  const uploadDir = path.isAbsolute(process.env.UPLOAD_DIR || 'uploads')
    ? process.env.UPLOAD_DIR
    : path.resolve(SERVER_DIR, process.env.UPLOAD_DIR || 'uploads');

  const sink = createSink();
  const employers = [];
  const seekerByBarangay = new Map(BARANGAYS.map((b) => [b, []]));
  const allSeekers = [];
  let employerIndex = 0;

  for (const [bIndex, barangay] of BARANGAYS.entries()) {
    for (let e = 1; e <= 5; e++) {
      const industry = INDUSTRIES[(bIndex * 5 + e - 1) % INDUSTRIES.length];
      const employer = seedEmployer(sink, hash, barangay, e, industry, adminId);
      employer.index = employerIndex++;
      employer.jobs = [];
      for (let j = 1; j <= 10; j++) {
        const closed = (j === 10 && e === 1);
        const expired = (j === 9 && e === 2);
        const job = seedJob(sink, employer, j, {
          status: closed ? 'closed' : 'published',
          expired,
          adminId,
        });
        employer.jobs.push(job);
      }
      employers.push(employer);
    }

    for (let s = 1; s <= 50; s++) {
      const seeker = seedSeeker(sink, hash, barangay, s);
      seekerByBarangay.get(barangay).push(seeker);
      allSeekers.push(seeker);
    }
  }

  const applications = seedApplications(sink, employers, seekerByBarangay);
  const notifications = seedNotifications(sink, employers, allSeekers);
  const moderation = seedModeration(sink, hash, adminId, uploadDir);
  const jarvitId = await ensureJarvit(client, sink, hash);
  const presentation = await seedPresentationAccounts(client, sink, hash, adminId);

  // One extra pending job from an accredited demo employer (chain stops before approve).
  const extraEmployer = employers[0];
  const extraJob = seedJob(sink, extraEmployer, 11, { status: 'pending', adminId });

  await sink.flush(client);
  return { adminId, employers, seekers: allSeekers, applications, notifications, moderation, extraJob, jarvitId, presentation, uploadDir };
}

async function verifyAndReport(client) {
  const { rows: perBarangay } = await client.query(
    `with b as (select unnest($1::text[]) as barangay),
          emp as (select e.* from public.employers e where e.email like 'employer.%@demo.joblinked.test'),
          seek as (select s.* from public.job_seekers s where s.email like 'seeker.%@demo.joblinked.test')
     select b.barangay,
       (select count(*)::int from emp e where e.barangay_district = b.barangay) as employers,
       (select count(*)::int from public.job_vacancies j join emp e on e.id = j.company_id
         where e.barangay_district = b.barangay and j.status = 'published'
           and (j.deadline is null or j.deadline >= current_date)) as published,
       (select count(*)::int from public.job_vacancies j join emp e on e.id = j.company_id
         where e.barangay_district = b.barangay and j.status = 'pending') as pending,
       (select count(*)::int from public.job_vacancies j join emp e on e.id = j.company_id
         where e.barangay_district = b.barangay and j.status = 'closed') as closed,
       (select count(*)::int from public.job_vacancies j join emp e on e.id = j.company_id
         where e.barangay_district = b.barangay and j.status = 'published' and j.deadline < current_date) as expired,
       (select count(*)::int from seek s where s.barangay_district = b.barangay) as seekers
     from b order by b.barangay`,
    [BARANGAYS],
  );

  const { rows: [totals] } = await client.query(`
    select
      (select count(*)::int from public.employers where email like 'employer.%@demo.joblinked.test') as employers,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status = 'published') as published,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status = 'published'
          and (j.deadline is null or j.deadline >= current_date)) as open_published,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status = 'published' and j.deadline < current_date) as expired,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status = 'pending') as pending,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status = 'closed') as closed,
      (select count(*)::int from public.job_seekers where email like 'seeker.%@demo.joblinked.test') as seekers,
      (select count(*)::int from public.job_applications a
        join public.job_vacancies j on j.id = a.job_id
        join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test') as applications,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like '%${DEMO_DOMAIN}' and not exists (select 1 from public.job_status_history h where h.job_id = j.id)) as jobs_without_history,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status in ('published', 'closed')
          and not (exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'draft')
               and exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'pending')
               and exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'approved')
               and exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = j.status))) as jobs_without_chain,
      (select count(*)::int from public.job_seekers
        where email like 'seeker.%@demo.joblinked.test'
          and (coalesce(btrim(first_name), '') = '' or coalesce(btrim(last_name), '') = ''
            or coalesce(btrim(phone), '') = '' or coalesce(btrim(barangay_district), '') = ''
            or birthdate is null or coalesce(btrim(employment_status), '') = ''
            or coalesce(btrim(preferred_position), '') = ''
            or coalesce(btrim(preferred_location), '') = ''
            or coalesce(array_length(skills, 1), 0) = 0
            or (coalesce(btrim(street_address), '') = '' and coalesce(btrim(subdivision_building), '') = ''))) as incomplete_seekers,
      (select count(*)::int from public.job_applications a
        join public.job_vacancies j on j.id = a.job_id
        join public.employers e on e.id = j.company_id
        where e.email like '%${DEMO_DOMAIN}' and j.status <> 'published') as applications_on_unpublished,
      (select count(*)::int from public.employment_history h join public.job_seekers s on s.id = h.seeker_id
        where s.email like 'seeker.%@demo.joblinked.test' and h.is_current) as current_employment
  `);

  const { rows: histogram } = await client.query(`
    select a.status, count(*)::int as n
      from public.job_applications a
      join public.job_vacancies j on j.id = a.job_id
      join public.employers e on e.id = j.company_id
     where e.email like 'employer.%@demo.joblinked.test'
     group by a.status order by a.status
  `);

  console.log('\n== Seeded demo data per barangay ==');
  console.log('  barangay            employers  published  pending  closed  expired  seekers');
  for (const r of perBarangay) {
    console.log(`  ${String(r.barangay).padEnd(20)} ${String(r.employers).padStart(9)} ${String(r.published).padStart(10)} ${String(r.pending).padStart(8)} ${String(r.closed).padStart(7)} ${String(r.expired).padStart(8)} ${String(r.seekers).padStart(8)}`);
  }
  console.log('\n== Grand totals (demo accounts only) ==');
  console.log(`  employers ${totals.employers}  published ${totals.published} (open ${totals.open_published}, expired ${totals.expired})  pending ${totals.pending}  closed ${totals.closed}`);
  console.log(`  seekers ${totals.seekers}  applications ${totals.applications}  current employment ${totals.current_employment}`);
  console.log(`  applications on unpublished jobs ${totals.applications_on_unpublished}  jobs without history ${totals.jobs_without_history}  jobs without chain ${totals.jobs_without_chain}`);
  console.log(`  incomplete seekers ${totals.incomplete_seekers}`);
  console.log('  application status histogram:');
  for (const r of histogram) console.log(`    ${String(r.status).padEnd(14)} ${r.n}`);

  assert.equal(totals.employers, 120, 'demo employer count');
  assert.ok(totals.published >= 1150 && totals.published <= 1200, `published count ${totals.published} outside 1150-1200`);
  assert.equal(totals.seekers, 1200, 'demo seeker count');
  assert.ok(totals.applications >= 380 && totals.applications <= 420, `applications ${totals.applications} outside 380-420`);
  assert.equal(totals.incomplete_seekers, 0, 'seekers below 100% profile completion');
  assert.ok(totals.expired <= Math.ceil(totals.published * 0.05), 'expired posts above 5%');
  assert.equal(totals.jobs_without_history, 0, 'jobs without status history');
  assert.equal(totals.jobs_without_chain, 0, 'jobs without draft->pending->approved chain');
  assert.equal(totals.applications_on_unpublished, 0, 'applications on unpublished jobs');
  assert.ok(totals.current_employment >= 35, 'accepted-employment trigger produced too few current rows');

  const { rows: [moderation] } = await client.query(`
    select
      (select count(*)::int from public.employers where email like 'moderation.employer${DEMO_DOMAIN}') as employer,
      (select count(*)::int from public.employer_accreditations a join public.employers e on e.id = a.company_id
        where e.email like 'moderation.employer${DEMO_DOMAIN}' and a.status = 'pending') as pending_accreditation,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'moderation.employer${DEMO_DOMAIN}' and j.status = 'pending') as pending_jobs,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email like 'employer.%@demo.joblinked.test' and j.status = 'pending') as extra_pending,
      (select count(*)::int from public.employer_documents d join public.employers e on e.id = d.company_id
        where e.email like 'moderation.employer${DEMO_DOMAIN}' and d.status = 'pending') as pending_documents
  `);
  console.log('\n== Moderation set ==');
  console.log(`  pending employer ${moderation.employer}  accreditation ${moderation.pending_accreditation}  jobs ${moderation.pending_jobs}  extra pending jobs ${moderation.extra_pending}  documents ${moderation.pending_documents}`);
  assert.equal(moderation.employer, 1, 'moderation employer');
  assert.equal(moderation.pending_accreditation, 1, 'pending accreditation');
  assert.equal(moderation.pending_jobs, 3, 'moderation employer pending jobs');
  assert.equal(moderation.extra_pending, 1, 'extra pending job');
  assert.equal(moderation.pending_documents, 1, 'pending document');
}

async function verifyPresentation(client) {
  const [adminEmail, employerEmail, seekerEmail] = PRESENTATION_EMAILS;
  const { rows: [p] } = await client.query(`
    select
      (select count(*)::int from auth."user" u
        where u.email = $1 and u.role = 'super-admin' and u."emailVerified") as admin_auth,
      (select count(*)::int from public.super_admins s join auth."user" u on u.id = s.id
        where s.email = $1 and s.status = 'active') as admin_row,
      (select count(*)::int from public.employers e
        where e.email = $2 and e.accreditation_status = 'approved') as employer,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email = $2 and j.status = 'published' and j.field = 'Information Technology'
          and j.deadline >= current_date) as jobs,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email = $2 and j.status = 'published'
          and not (exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'draft')
               and exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'pending')
               and exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'approved')
               and exists (select 1 from public.job_status_history h where h.job_id = j.id and h.status = 'published'))) as jobs_without_chain,
      (select count(*)::int from public.job_vacancies j join public.employers e on e.id = j.company_id
        where e.email = $2 and exists (
          select 1 from unnest(j.skills) s
           where s not in (select value from public.reference_data where category = 'skill'))) as off_vocab_skills,
      (select count(*)::int from public.job_seekers s
        where s.email = $3
          and coalesce(btrim(s.first_name), '') <> '' and coalesce(btrim(s.last_name), '') <> ''
          and coalesce(btrim(s.phone), '') <> '' and coalesce(btrim(s.barangay_district), '') <> ''
          and s.birthdate is not null and coalesce(btrim(s.employment_status), '') <> ''
          and coalesce(btrim(s.preferred_position), '') <> '' and coalesce(btrim(s.preferred_location), '') <> ''
          and coalesce(array_length(s.skills, 1), 0) > 0
          and (coalesce(btrim(s.street_address), '') <> '' or coalesce(btrim(s.subdivision_building), '') <> '')) as seeker_complete,
      (select count(*)::int from public.education ed join public.job_seekers s on s.id = ed.seeker_id
        where s.email = $3) as seeker_education,
      (select count(*)::int from public.work_experience w join public.job_seekers s on s.id = w.seeker_id
        where s.email = $3) as seeker_experience,
      (select count(*)::int from auth."user" where lower(email) = any($4::text[])) as retired
  `, [adminEmail, employerEmail, seekerEmail, RETIRED_PRESENTATION_EMAILS]);

  console.log('\n== Presentation accounts (@joblinked.site) ==');
  console.log(`  super-admin ${adminEmail}  auth role ok ${p.admin_auth}  profile row ${p.admin_row}`);
  console.log(`  employer ${employerEmail}  accredited ${p.employer}  published IT jobs ${p.jobs}  chain missing ${p.jobs_without_chain}  skills outside vocabulary ${p.off_vocab_skills}`);
  console.log(`  seeker ${seekerEmail}  100% complete ${p.seeker_complete}  education ${p.seeker_education}  work experience ${p.seeker_experience}  retired @joblinked.test rows ${p.retired}`);
  assert.equal(p.admin_auth, 1, 'presentation super-admin auth role');
  assert.equal(p.admin_row, 1, 'presentation super-admin profile row');
  assert.equal(p.employer, 1, 'presentation employer accredited');
  assert.equal(p.jobs, 10, 'presentation employer published IT jobs');
  assert.equal(p.jobs_without_chain, 0, 'presentation jobs without full status chain');
  assert.equal(p.off_vocab_skills, 0, 'presentation job skills outside the vocabulary');
  assert.equal(p.seeker_complete, 1, 'presentation seeker below 100% profile completion');
  assert.equal(p.seeker_education, 1, 'presentation seeker education');
  assert.equal(p.seeker_experience, 1, 'presentation seeker work experience');
  assert.equal(p.retired, 0, 'retired @joblinked.test presentation rows still present');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const client = await pool.connect();
  try {
    const keep = await resolveKeepSet(client);
    const counts = await purgeCounts(client);
    printKeep(keep);
    printCounts(counts);
    if (DRY) {
      if (!PURGE_ONLY) printSeedPlan();
      return;
    }

    const hash = PURGE_ONLY ? null : await bcrypt.hash(PASSWORD, 10);
    await client.query('begin');
    try {
      const deleted = await purge(client);
      console.log('\n== Deleted ==');
      for (const [t, n] of Object.entries(deleted)) console.log(`  ${t.padEnd(22)} ${n}`);
      printRemaining(await remainingCounts(client));

      if (!PURGE_ONLY) {
        await seed(client, hash);
        await verifyAndReport(client);
        await verifyPresentation(client);
      }
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error('\nseed-demo failed:', e.message);
  process.exitCode = 1;
});
