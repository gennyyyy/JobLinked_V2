# JobLinked — Data Dictionary

**Project:** JobLinked · PESO Santa Maria, Bulacan — employment matching service
**Source of truth:** `db/schema.sql` (portable PostgreSQL, ADR-020), kept in lockstep with `supabase/migration.sql`
**Generated:** 2026-12-02 · **Scope:** every table, column, enum, constraint, foreign key, and trigger in the database
**Related docs:** `db/README.md` (setup & backup), `docs/arch/` (ADRs), `db/seed.sql` (reference vocabularies)

---

## 1. How to read this document

- **29 tables** in two schemas: **24 `public` app tables + 5 `auth` tables** owned by Better Auth (ADR-056).
- **6 PostgreSQL enums** define every status/role value list (§2). App code can never write an unlisted value into an enum column — the database rejects it.
- Per-table format:

  | Column | Type | Null | Default | Constraints | Description |

  - **Type** — PostgreSQL type.
  - **Null** — whether the column may hold SQL `NULL`.
  - **Constraints** — `PK` (primary key), `FK → table.column (behavior)` (foreign key), `UQ` (unique), `CHK` (check rule). "UQ (guarded)" = unique index created only if no duplicate rows exist at migration time.
  - **Description** — what the column means in the domain.

### Conventions

- **Identity model:** `job_seekers`, `employers`, and `super_admins` all use a plain `uuid` primary key with no default. The API fills it from the Better Auth `auth."user".id` during registration provisioning (`POST /api/auth/provision`) — one row per authenticated account, joined by the same id.
- **Files on disk:** resumes and accreditation documents live on the server's disk; the database stores only their **path** (`resumes.file_path`, `employer_documents.file_path`). A database dump alone is not a complete backup (see `db/README.md` §5). The exception is `profile_images`, which stores image **bytes** directly.
- **Deliberately FK-less columns** (ADR-041): `notifications.user_id`, `profile_images.owner_id`, `audit_logs.user_id`, and `legal_documents.updated_by` point at one of the three role tables, but Postgres FKs can only target one table — so the app layer enforces ownership instead.
- **Timestamps** (`timestamptz`) are timezone-aware; `created_at`/`updated_at` default to `now()`.
- The `user_role` enum is declared (§2) but currently unused — role columns use `text` + `CHECK` constraints instead.

---

## 2. Enums (allowed value lists)

| Enum | Used by | Allowed values |
|---|---|---|
| `user_role` | *(declared, not currently referenced)* | `super-admin`, `employer`, `job-seeker` |
| `account_status` | `*.status` on the three role tables | `active`, `inactive`, `suspended` |
| `job_status` | `job_vacancies.status`, `job_status_history.status` | `draft`, `pending`, `approved`, `rejected`, `published`, `closed`, `archived` |
| `application_status` | `job_applications.status`, `application_status_history.status` | `Applied`, `Under Review`, `Interview`, `Accepted`, `Rejected`, `Placed`, `Terminated` |
| `accreditation_status` | `employer_accreditations.status`, `employers.accreditation_status` | `none`, `pending`, `approved`, `rejected`, `resubmission`, `revoked` |
| `document_status` | `employer_documents.status` | `pending`, `verified`, `rejected`, `missing` |

### Free-text columns with CHECK-restricted values

| Column | Allowed values |
|---|---|
| `job_vacancies.employment_type` | `Full-time`, `Part-time`, `Contractual`, `Seasonal`, `Casual`, `Job Order`, `Project-based`, `Internship` (or NULL) |
| `job_vacancies.work_arrangement` | `On-site`, `Remote / Work from home`, `Hybrid` |
| `job_prohibited_flags.severity` | `blocked`, `held` |
| `job_prohibited_flags.resolved` | `cleared`, `approved`, `rejected` (or NULL while unresolved) |
| `employer_document_petitions.status` | `pending`, `approved`, `rejected` |
| `admin_invites.role` | `job-seeker`, `employer`, `super-admin` |
| `pending_signups.role` | `job-seeker`, `employer` |
| `profile_images.kind` | `seeker-avatar`, `employer-logo` |
| `profile_images.mime` | `image/png`, `image/jpeg`, `image/webp` |

### Controlled vocabularies (`reference_data` rows, seeded by `db/seed.sql`)

| `category` | Values (in sort order) |
|---|---|
| `employment_type` | Full-time, Part-time, Contractual, Seasonal, Casual, Job Order, Project-based, Internship |
| `education_level` | Elementary, High School, Senior High School, Vocational, College, Post-Graduate |
| `job_field` | Administrative & Office, Sales & Retail, Food & Beverage, Production & Manufacturing, Construction, Logistics & Delivery, Customer Service, Healthcare, Education, Information Technology, Finance & Accounting, Human Resources, Engineering, Maintenance & Repair, Security Services |
| `skill` | Customer Service, Cashiering, Inventory, MS Excel, Data Entry, Welding, Electrical Wiring, Driving, Food Preparation, Housekeeping, Sales, … (seeded list, extended over time) |
| `custom_role` | Super-admin-defined staff roles; `details` JSON carries `{ base_role, permissions[], description }` (migration 005) |

---

## 3. Table inventory (grouped by domain)

| Domain | Tables |
|---|---|
| Accounts & roles | `job_seekers`, `employers`, `super_admins`, `reference_data`, `admin_invites`, `pending_signups` |
| Employer accreditation | `employer_accreditations`, `employer_documents`, `employer_document_petitions` |
| Jobs & applications | `job_vacancies`, `job_status_history`, `job_prohibited_flags`, `job_applications`, `application_status_history`, `resumes`, `employment_history` |
| Seeker profile detail | `education`, `work_experience` |
| Platform / system | `notifications`, `profile_images`, `audit_logs`, `user_preferences`, `legal_documents`, `schema_migrations` |
| Auth (Better Auth, `auth` schema) | `auth."user"`, `auth."session"`, `auth."account"`, `auth."verification"`, `auth."twoFactor"` |

---

## 4. Public schema — tables

### 4.1 Accounts & roles

#### `job_seekers` — Job seeker accounts and employment profile

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | — | PK | Account id; equals the Better Auth `auth."user".id` assigned at provisioning |
| `first_name` / `middle_name` / `last_name` / `suffix` | text | No | `''` | — | Structured legal name parts |
| `full_name` | text | No | `''` | — | Display name (denormalised from the parts; change is cooldown-gated, see `name_changed_at`) |
| `email` | text | No | `''` | UQ (guarded) | Login/contact email; unique across all seekers |
| `phone` | text | Yes | — | — | Mobile number |
| `lot`, `block`, `house_number_unit`, `street_address`, `subdivision_building`, `barangay_district`, `city_municipality`, `province_state`, `postal_code`, `country` | text | mostly Yes | `country = 'Philippines'` | — | Structured residential address (RA 10173 registration data) |
| `nationality` | text | No | `'Filipino'` | — | Nationality (migration 022) |
| `birthdate` | date | Yes | — | — | Date of birth |
| `headline` | text | Yes | — | — | Short profile headline shown on the profile |
| `education_summary`, `experience_summary` | text | Yes | — | — | Free-text profile summaries |
| `skills` | text[] | No | `{}` | GIN index | Skill tags from the `skill` vocabulary; powers AI/rule matching |
| `employment_status` | text | Yes | — | — | Current employment state (e.g. Employed / Unemployed) |
| `preferred_position` | text | Yes | — | — | Desired job title |
| `field` | text | Yes | — | — | Preferred job field (`job_field` vocabulary) |
| `preferred_location` | text | Yes | — | — | Preferred work location |
| `status` | account_status | No | `active` | — | Account lifecycle: active / inactive / suspended |
| `terms_accepted_at` | timestamptz | Yes | — | — | When RA 10173 consent was given (ADR-059); NULL = pre-migration account |
| `terms_version` | text | Yes | — | — | Version of the terms accepted |
| `custom_role_id` | bigint | Yes | — | FK → `reference_data.id` (set null) | Super-admin custom-role tag; NULL = none |
| `created_at` / `updated_at` | timestamptz | No | `now()` | — | Row timestamps |
| `name_changed_at` | timestamptz | Yes | — | — | Last display-name change (ADR-058); NULL = never changed (first change free) |

#### `employers` — Employer accounts and company profile

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | — | PK | Account id (= Better Auth user id) |
| `first_name` / `middle_name` / `last_name` / `suffix` / `full_name` | text | No | `''` | — | Representative's name parts and display name |
| `email` | text | No | `''` | UQ (guarded) | Representative login/contact email |
| `phone` | text | Yes | — | — | Contact number |
| `company_name` | text | No | `''` | — | Registered company name (trigram-indexed for search) |
| `company_email` | text | Yes | — | — | Official company email |
| `industry` | text | Yes | — | — | Line of business |
| `house_number_unit`, `street_address`, `subdivision_building`, `barangay_district`, `city_municipality`, `province_state`, `postal_code`, `country` | text | mostly Yes | `country = 'Philippines'` | — | Company address (same structured layout as seekers) |
| `representative_email`, `representative_position`, `representative_phone` | text | Yes | — | — | Accreditation contact details for the company representative |
| `website` | text | Yes | — | — | Company website |
| `description` | text | Yes | — | — | Company blurb |
| `logo_path` | text | Yes | — | — | Legacy path for a logo file; current logos are bytes in `profile_images` |
| `accreditation_status` | accreditation_status | Yes | NULL | — | **Denormalised mirror** of the latest accreditation decision, maintained by trigger (§7); NULL = never accredited |
| `accreditation_remarks` | text | Yes | NULL | — | Reviewer remarks mirrored for rejected / revoked / resubmission states only |
| `terms_accepted_at` / `terms_version` | timestamptz / text | Yes | — | — | RA 10173 consent (ADR-059) |
| `status` | account_status | No | `active` | — | Account lifecycle |
| `custom_role_id` | bigint | Yes | — | FK → `reference_data.id` (set null) | Custom-role tag |
| `created_at` / `updated_at` | timestamptz | No | `now()` | — | Row timestamps |
| `name_changed_at` | timestamptz | Yes | — | — | Display-name change cooldown marker (ADR-058) |

#### `super_admins` — PESO staff / administrator accounts

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | — | PK | Account id (= Better Auth user id) |
| `first_name` / `middle_name` / `last_name` / `suffix` / `full_name` | text | No | `''` | — | Name parts and display name |
| `email` | text | No | `''` | UQ (guarded) | Staff login email |
| `status` | account_status | No | `active` | — | Account lifecycle |
| `custom_role_id` | bigint | Yes | — | FK → `reference_data.id` (set null) | Custom-role tag defining this staff account's permissions |
| `created_at` / `updated_at` | timestamptz | No | `now()` | — | Row timestamps |
| `name_changed_at` | timestamptz | Yes | — | — | Display-name change cooldown marker (ADR-058) |

#### `reference_data` — Shared dropdown vocabularies and custom roles

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | Auto-increment id referenced by `custom_role_id` columns |
| `category` | text | No | — | UQ with `value` | Vocabulary name: `employment_type`, `education_level`, `job_field`, `skill`, `custom_role` |
| `value` | text | No | — | UQ with `category` | The list entry (e.g. "Information Technology") |
| `sort_order` | int | No | `0` | — | Display order in dropdowns |
| `details` | jsonb | Yes | — | — | Extra data; for `custom_role` rows: `{ base_role, permissions[], description }` (migration 005) |

#### `admin_invites` — Registration payloads staged for admin-created accounts (migration 018)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `user_id` | uuid | No | — | PK, FK → `auth."user".id` (cascade) | The invited, not-yet-verified user |
| `role` | text | No | — | CHK in (`job-seeker`, `employer`, `super-admin`) | Role the invite provisions |
| `custom_role_id` | bigint | Yes | — | FK → `reference_data.id` (set null) | Custom role to attach (staff invites) |
| `profile` | jsonb | No | `{}` | — | Registration-form payload applied at provisioning |
| `created_at` | timestamptz | No | `now()` | — | When the invite was created |

#### `pending_signups` — Registration payloads held for unverified self-signups (migration 018)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `user_id` | uuid | No | — | PK, FK → `auth."user".id` (cascade) | The signup user awaiting email verification |
| `role` | text | No | — | CHK in (`job-seeker`, `employer`) | Role to provision after verification |
| `profile` | jsonb | No | `{}` | — | Registration-form payload; claimed by provisioning in the same transaction as the role-row insert |
| `created_at` | timestamptz | No | `now()` | — | When the signup was staged |

### 4.2 Employer accreditation

#### `employer_accreditations` — PESO accreditation reviews of employers

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Review record id |
| `company_id` | uuid | No | — | FK → `employers.id` (cascade) | The employer under review |
| `status` | accreditation_status | No | `pending` | — | Review outcome; only one `pending` row per company (partial unique index) |
| `remarks` | text | Yes | — | — | Reviewer notes |
| `decided_by` | uuid | Yes | — | FK → `super_admins.id` (set null) | Staff member who decided |
| `submitted_at` | timestamptz | No | `now()` | — | When the review request was filed |
| `decided_at` | timestamptz | Yes | — | — | When the decision was made |

#### `employer_documents` — Documents submitted for accreditation review

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Document record id |
| `company_id` | uuid | No | — | FK → `employers.id` (cascade) | Owning employer |
| `accreditation_id` | uuid | Yes | — | FK → `employer_accreditations.id` (set null) | Review batch the document belongs to |
| `doc_type` | text | No | — | — | Document kind (e.g. business permit) |
| `file_path` | text | No | — | Indexed | Path of the file on the server disk (not the bytes) |
| `file_name` | text | No | — | — | Original filename shown to users |
| `status` | document_status | No | `pending` | — | Review state: pending / verified / rejected / missing |
| `remarks` | text | Yes | — | — | Reviewer notes |
| `uploaded_at` | timestamptz | No | `now()` | — | Upload time |
| `reviewed_by` | uuid | Yes | — | FK → `super_admins.id` (set null) | Reviewing staff member |
| `reviewed_at` | timestamptz | Yes | — | — | Review time |

#### `employer_document_petitions` — Requests to add/replace an accreditation document type

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Petition id |
| `company_id` | uuid | No | — | FK → `employers.id` (cascade) | Requesting employer |
| `accreditation_id` | uuid | Yes | — | FK → `employer_accreditations.id` (set null) | Review batch it belongs to |
| `doc_type` | text | No | — | — | Document type petitioned for |
| `reason` | text | No | — | — | Why the employer needs the exception |
| `status` | text | No | `pending` | CHK in (`pending`, `approved`, `rejected`) | Petition outcome; one pending petition per (company, doc_type) via partial unique index |
| `remarks` | text | Yes | — | — | Staff notes |
| `decided_by` | uuid | Yes | — | FK → `super_admins.id` (set null) | Deciding staff member |
| `created_at` / `decided_at` | timestamptz | No / Yes | `now()` / — | — | Filed / decided timestamps |

### 4.3 Jobs & applications

#### `job_vacancies` — Job postings

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Vacancy id |
| `company_id` | uuid | No | — | FK → `employers.id` (cascade) | Posting employer |
| `title` | text | No | — | Trigram index | Job title (searchable) |
| `field` | text | Yes | — | Indexed | Job field (`job_field` vocabulary); drives the Browse Jobs filter and matching |
| `office` | text | Yes | — | — | Office/branch name |
| `location` | text | Yes | — | Trigram index | Work location text |
| `employment_type` | text | Yes | — | CHK: NULL or one of the 8 seeded types | Full-time, Part-time, … |
| `work_arrangement` | text | No | `'On-site'` | CHK in (`On-site`, `Remote / Work from home`, `Hybrid`) | Where the work happens (migration 006) |
| `salary_min` / `salary_max` | numeric | Yes | — | CHK: `salary_min <= salary_max` when both present | Offered salary range |
| `description` | text | Yes | — | Trigram index | Full job description |
| `requirements` | text | Yes | — | — | Qualification requirements |
| `benefits` | text | Yes | — | — | Benefits offered |
| `vacancies` | int | No | `1` | — | Number of open slots |
| `deadline` | date | Yes | — | Indexed | Application deadline (drives the expired-jobs counter and application guard) |
| `instructions` | text | Yes | — | — | How to apply / special instructions |
| `tags` | text[] | No | `{}` | — | Posting highlights (marketing keywords) — **not** skills |
| `skills` | text[] | No | `{}` | GIN index | Required skills from the `skill` vocabulary; powers matching (migration 016) |
| `status` | job_status | No | `draft` | — | Lifecycle: `draft` → `pending` → `approved` → `published` → `closed` → `archived`; `rejected` possible at review |
| `remarks` | text | Yes | — | — | Admin remarks about the posting |
| `created_at` / `updated_at` | timestamptz | No | `now()` | — | Row timestamps |
| `published_at` | timestamptz | Yes | — | — | When the posting went live |
| `closed_at` | timestamptz | Yes | — | — | When it was closed |
| `archived_at` | timestamptz | Yes | — | — | When it was archived |

#### `job_status_history` — Audit trail of posting status changes

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | History row id |
| `job_id` | uuid | No | — | FK → `job_vacancies.id` (cascade), indexed | Vacancy whose status changed |
| `status` | job_status | No | — | — | The status entered |
| `remarks` | text | Yes | — | — | Notes recorded with the change |
| `changed_by` | uuid | Yes | — | — (no FK; may be an employer or staff id) | Who made the change |
| `changed_at` | timestamptz | No | `now()` | — | When it changed |

#### `job_prohibited_flags` — Prohibited-content moderation flags on postings (RA 8972-style fee/abuse screening)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Flag id |
| `job_id` | uuid | No | — | FK → `job_vacancies.id` (cascade), indexed | Flagged posting; only one unresolved flag per job (partial unique index) |
| `matched_terms` | text[] | No | — | — | Prohibited terms the text matched |
| `source_fields` | text[] | No | — | — | Which posting fields contained the matches |
| `severity` | text | No | — | CHK in (`blocked`, `held`) | `blocked` = posting refused; `held` = queued for staff review |
| `resolved` | text | Yes | — | CHK in (`cleared`, `approved`, `rejected`) | Resolution; NULL while open |
| `resolved_by` | uuid | Yes | — | — (no FK) | Staff member who resolved |
| `resolved_at` | timestamptz | Yes | — | — | Resolution time |
| `created_at` | timestamptz | No | `now()` | — | When flagged |

#### `resumes` — Job seeker résumé files (one per seeker)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Resume record id |
| `seeker_id` | uuid | No | — | FK → `job_seekers.id` (cascade), UQ | Owner; the unique constraint enforces **one resume per account** (migration 014) |
| `file_path` | text | No | — | Indexed | Path of the stored file on disk |
| `file_name` | text | No | — | — | Original filename shown to users |
| `uploaded_at` | timestamptz | No | `now()` | — | Upload time |

#### `job_applications` — Applications from seekers to vacancies

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Application id |
| `job_id` | uuid | No | — | FK → `job_vacancies.id` (cascade), indexed | Vacancy applied to |
| `seeker_id` | uuid | No | — | FK → `job_seekers.id` (cascade), indexed | Applicant |
| `status` | application_status | No | `'Applied'` | — | Progress: `Applied` → `Under Review` → `Interview` → `Accepted`/`Rejected`; `Placed`/`Terminated` for PESO placement records |
| `employer_notes` | text | Yes | — | — | Private employer notes on the applicant |
| `interview_at` | timestamptz | Yes | — | — | Scheduled interview time |
| `interview_instructions` | text | Yes | — | — | Interview details/venue |
| `applied_at` | timestamptz | No | `now()` | — | Submission time (indexed for the recent-applications lists) |
| `updated_at` | timestamptz | No | `now()` | — | Last status change |
| *(table)* | — | — | — | UQ (`job_id`, `seeker_id`) | A seeker can apply to a given vacancy only once |

#### `application_status_history` — Audit trail of application status changes

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | History row id |
| `application_id` | uuid | No | — | FK → `job_applications.id` (cascade), indexed | Application whose status changed |
| `status` | application_status | No | — | — | The status entered |
| `remarks` | text | Yes | — | — | Notes recorded with the change |
| `changed_by` | uuid | Yes | — | — (no FK) | Who made the change |
| `changed_at` | timestamptz | No | `now()` | — | When it changed |

#### `employment_history` — Placement records auto-maintained from application outcomes

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | History record id |
| `application_id` | uuid | Yes | — | FK → `job_applications.id` (set null); partial UQ when non-null | The application that produced the placement; NULL-able so the record survives application deletion |
| `seeker_id` | uuid | No | — | FK → `job_seekers.id` (cascade), indexed | The employed seeker |
| `employer_name` | text | No | — | — | Company name snapshot from the vacancy's employer |
| `position` | text | No | — | — | Job title snapshot |
| `start_date` / `end_date` | date | Yes | — | — | Employment period |
| `is_current` | boolean | No | `false` | — | Whether this is the seeker's active job (trigger keeps at most one) |
| `created_at` | timestamptz | No | `now()` | — | When the record was created |

### 4.4 Seeker profile detail

#### `education` — Educational background entries

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | Entry id |
| `seeker_id` | uuid | No | — | FK → `job_seekers.id` (cascade), indexed | Owner |
| `level` | text | No | — | — | Attainment level (`education_level` vocabulary: Elementary … Post-Graduate) |
| `school` | text | No | — | — | School/institution name |
| `field` | text | Yes | — | — | Field of study |
| `start_year` / `end_year` | int | Yes | — | CHK: `end_year >= start_year` when both present | Years attended |

#### `work_experience` — Prior work experience entries

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | Entry id |
| `seeker_id` | uuid | No | — | FK → `job_seekers.id` (cascade), indexed | Owner |
| `company` | text | No | — | — | Company worked for |
| `position` | text | No | — | — | Role held |
| `start_date` / `end_date` | date | Yes | — | CHK: `end_date >= start_date` when both present | Employment period |
| `description` | text | Yes | — | — | Duties/achievements |

### 4.5 Platform / system

#### `notifications` — In-app notifications for any user (no FK by design, ADR-041)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | Notification id |
| `user_id` | uuid | No | — | Indexed (composite with `created_at`) | Recipient; no FK — may be a seeker, employer, or staff id |
| `type` | text | No | — | — | Notification category (application update, announcement, …) |
| `title` / `message` | text | No | — | — | Display text |
| `link` | text | Yes | — | — | In-app route the notification opens |
| `is_read` | boolean | No | `false` | — | Read marker |
| `created_at` | timestamptz | No | `now()` | — | Sent time |

#### `profile_images` — Avatars and company logos stored as bytes (ADR-040)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `owner_id` | uuid | No | — | PK (with `kind`) | Seeker or employer account id (no FK — spans three role tables) |
| `kind` | text | No | — | PK (with `owner_id`); CHK in (`seeker-avatar`, `employer-logo`) | Which image this is |
| `mime` | text | No | — | CHK in (`image/png`, `image/jpeg`, `image/webp`) | Image format |
| `bytes` | bytea | No | — | CHK `octet_length(bytes) <= 2097152` | Image content, ≤ 2 MB |
| `updated_at` | timestamptz | No | `now()` | — | Last replacement |

#### `audit_logs` — Administrative action log (best-effort, written by the API)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | bigint | No | identity | PK | Log entry id |
| `user_id` | uuid | Yes | — | Indexed (no FK) | Acting user's account id; NULL for system actions |
| `action` | text | No | — | — | What was done (e.g. `accreditation.approve`) |
| `entity` / `entity_id` | text | Yes | — | — | Target table name and row id (text — spans tables) |
| `details` | jsonb | Yes | — | — | Structured extra data about the action |
| `created_at` | timestamptz | No | `now()` | — | When it happened (indexed descending) |

#### `user_preferences` — Per-user notification preferences (ADR-053-era settings)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `user_id` | uuid | No | — | PK | Any role-table account id |
| `application_updates` | boolean | No | `true` | — | Whether to receive application status notifications |
| `community_announcements` | boolean | No | `true` | — | Whether to receive announcements |
| `updated_at` | timestamptz | No | `now()` | — | Last change |

#### `legal_documents` — Editable privacy notice & terms of use (ADR-053)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `key` | text | No | — | PK | Document key: `privacy`, `terms` |
| `body` | text | No | — | — | Current document text (seeded idempotently; edited by super-admins) |
| `updated_at` | timestamptz | No | `now()` | — | Last edit |
| `updated_by` | uuid | Yes | — | — (no FK) | Staff member who last edited |

#### `schema_migrations` — Applied-migration ledger (migration 011)

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `name` | text | No | — | PK | Migration filename already applied |
| `applied_at` | timestamptz | Yes | `now()` | — | When it was applied |

---

## 5. Auth schema — Better Auth tables (ADR-056)

Managed entirely by **Better Auth** (`server/src/ba.js`); column names are exactly what `npx auth generate` emits. **Never alter these by hand** — schema changes go through the library's generated migrations. The app's role tables (`job_seekers` / `employers` / `super_admins`) join to `auth."user"` by sharing the same id.

#### `auth."user"` — Authenticated identities

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Auth identity id; copied into the matching role table at provisioning |
| `name` | text | No | — | — | Display name from registration |
| `email` | text | No | — | UQ | Login email |
| `emailVerified` | boolean | No | — | — | Whether the email was verified |
| `image` | text | Yes | — | — | Auth-profile image URL (app avatars live in `profile_images`) |
| `createdAt` / `updatedAt` | timestamptz | No | `CURRENT_TIMESTAMP` | — | Row timestamps |
| `role` | text | Yes | — | — | Role label mirrored for auth plugins; the role tables are authoritative |
| `banned` / `banReason` / `banExpires` | boolean / text / timestamptz | Yes | — | — | Admin-plugin ban state |
| `twoFactorEnabled` | boolean | Yes | — | — | Whether 2FA is active for this user |

#### `auth."session"` — Active login sessions

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Session id |
| `expiresAt` | timestamptz | No | — | — | When the session token expires |
| `token` | text | No | — | UQ | Session token (hashed/compared by Better Auth) |
| `createdAt` / `updatedAt` | timestamptz | No | `CURRENT_TIMESTAMP` | — | Row timestamps |
| `ipAddress` / `userAgent` | text | Yes | — | — | Client context captured at login |
| `userId` | uuid | No | — | FK → `auth."user".id` (cascade), indexed | Owning user |
| `impersonatedBy` | text | Yes | — | — | Marks sessions created by admin impersonation |

#### `auth."account"` — Credential / OAuth provider links

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Account-link id |
| `accountId` | text | No | — | — | Provider-side account id |
| `providerId` | text | No | — | — | Provider (e.g. `credential` for email+password) |
| `userId` | uuid | No | — | FK → `auth."user".id` (cascade), indexed | Owning user |
| `accessToken` / `refreshToken` / `idToken` | text | Yes | — | — | OAuth tokens (unused for credential logins) |
| `accessTokenExpiresAt` / `refreshTokenExpiresAt` | timestamptz | Yes | — | — | Token expiries |
| `scope` | text | Yes | — | — | Granted OAuth scopes |
| `password` | text | Yes | — | — | **Password hash** for credential logins (managed by Better Auth) |
| `createdAt` / `updatedAt` | timestamptz | No | `CURRENT_TIMESTAMP` | — | Row timestamps |

#### `auth."verification"` — Email-verification / token records

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | Verification id |
| `identifier` | text | No | — | Indexed | What is being verified (e.g. email) |
| `value` | text | No | — | — | Token value |
| `expiresAt` | timestamptz | No | — | — | Token expiry |
| `createdAt` / `updatedAt` | timestamptz | No | `CURRENT_TIMESTAMP` | — | Row timestamps |

#### `auth."twoFactor"` — Two-factor authentication secrets

| Column | Type | Null | Default | Constraints | Description |
|---|---|---|---|---|---|
| `id` | uuid | No | `gen_random_uuid()` | PK | 2FA record id |
| `secret` | text | No | — | Indexed | TOTP secret (managed by Better Auth) |
| `backupCodes` | text | No | — | — | Backup codes (managed by Better Auth) |
| `userId` | uuid | No | — | FK → `auth."user".id` (cascade), indexed | Owning user |
| `verified` | boolean | Yes | — | — | Whether 2FA setup was confirmed |
| `failedVerificationCount` | integer | Yes | — | — | Wrong-code attempts |
| `lockedUntil` | timestamptz | Yes | — | — | Lockout window after repeated failures |

---

## 6. Relationships (foreign-key map)

Cascade behavior: **cascade** = child rows deleted with the parent; **set null** = child keeps existing with a dangling-free NULL.

```
auth."user" ─┬─< auth."session"        (userId, cascade)
             ├─< auth."account"        (userId, cascade)
             ├─< auth."twoFactor"      (userId, cascade)
             ├─< admin_invites         (user_id, cascade)  ──> reference_data (custom_role_id, set null)
             └─< pending_signups       (user_id, cascade)

reference_data ─< custom_role_id on job_seekers / employers / super_admins (set null)

employers ─┬─< employer_accreditations  (company_id, cascade) ──> super_admins (decided_by, set null)
           ├─< employer_documents       (company_id, cascade) ──> employer_accreditations (accreditation_id, set null),
           │                                                      super_admins (reviewed_by, set null)
           ├─< employer_document_petitions (company_id, cascade) ──> employer_accreditations (accreditation_id, set null),
           │                                                          super_admins (decided_by, set null)
           └─< job_vacancies            (company_id, cascade)

job_vacancies ─┬─< job_status_history    (job_id, cascade)
               ├─< job_prohibited_flags (job_id, cascade)
               └─< job_applications     (job_id, cascade)     [UQ job_id+seeker_id]

job_seekers ─┬─< resumes                  (seeker_id, cascade)  [UQ seeker_id — one resume per seeker]
             ├─< job_applications        (seeker_id, cascade)
             ├─< education               (seeker_id, cascade)
             ├─< work_experience         (seeker_id, cascade)
             └─< employment_history      (seeker_id, cascade)

job_applications ─┬─< application_status_history (application_id, cascade)
                  └─o─ employment_history        (application_id, set null; partial UQ — at most one record per application)

No FK (app-enforced ownership): notifications.user_id, profile_images.owner_id (PK),
audit_logs.user_id, legal_documents.updated_by, job_status_history.changed_by,
application_status_history.changed_by, job_prohibited_flags.resolved_by
```

---

## 7. Triggers & automation (behavior enforced by the database)

| Trigger | On | Does |
|---|---|---|
| `record_accepted_employment` | `job_applications` (INSERT, or UPDATE of `status`) | When an application reaches `Accepted`/`Placed`: closes any other current `employment_history` row for the seeker, then creates (or re-activates) the placement record using the employer name and job title snapshot. When the status becomes `Terminated`: ends the placement (`is_current = false`, `end_date` set). |
| `trg_sync_accreditation_status` | `employer_accreditations` (INSERT, or UPDATE of `status`/`remarks`) | Mirrors the decision onto `employers.accreditation_status` / `accreditation_remarks` (remarks kept only for `rejected`, `revoked`, `resubmission`). |

### Notable uniqueness rules (partial unique indexes)

| Rule | Table | Meaning |
|---|---|---|
| One resume per seeker | `resumes (seeker_id)` | A seeker has exactly one résumé file |
| One application per (job, seeker) | `job_applications (job_id, seeker_id)` | No duplicate applications |
| One pending accreditation per company | `employer_accreditations (company_id) WHERE status='pending'` | No stacked pending reviews |
| One pending petition per (company, doc type) | `employer_document_petitions (company_id, doc_type) WHERE status='pending'` | No duplicate petitions |
| One open moderation flag per job | `job_prohibited_flags (job_id) WHERE resolved IS NULL` | A posting is flagged at most once until resolved |
| One email per account | `job_seekers / employers / super_admins (email)` | Unique index (skipped with a NOTICE if legacy duplicates exist — dedupe first, re-run) |
| One current job per seeker | `employment_history (application_id) WHERE application_id IS NOT NULL` | A placement belongs to one application |

---

## 8. Counts

- **Tables:** 24 `public` + 5 `auth` = **29**
- **Enums:** 6
- **Triggers:** 2
- **Extensions:** `pgcrypto` (uuid generation), `pg_trgm` (fuzzy text search indexes; optional — skipped with a notice if unavailable)
