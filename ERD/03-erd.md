# 03 — Entity Relationship Diagram (ERD)

PostgreSQL schema from [db/schema.sql](file:///e:/code_ni_hans/peso_project/db/schema.sql): **5 tables** in `auth` schema (Better Auth) + **24 tables** in `public` schema (**29 tables total**), 6 custom enums, and 2 database triggers.

---

## 1. Master System ERD (All 29 Tables & Relationships)

> Note: `auth_*` represents tables in the `auth` schema (`auth.user`, `auth.session`, `auth.account`, `auth.verification`, `auth.twoFactor`). `notifications`, `audit_logs`, `profile_images`, and `user_preferences` reference role UUIDs logically without hard FKs so rows can span all three role tables.

```mermaid
erDiagram
  auth_user ||--o{ auth_session : "userId (cascade)"
  auth_user ||--o{ auth_account : "userId (cascade)"
  auth_user ||--o{ auth_twoFactor : "userId (cascade)"
  auth_user ||--o| admin_invites : "user_id (cascade)"
  auth_user ||--o| pending_signups : "user_id (cascade)"
  auth_user ||--o| job_seekers : "same UUID id via provision"
  auth_user ||--o| employers : "same UUID id via provision"
  auth_user ||--o| super_admins : "same UUID id via provision"

  reference_data ||--o{ job_seekers : "custom_role_id (set null)"
  reference_data ||--o{ employers : "custom_role_id (set null)"
  reference_data ||--o{ super_admins : "custom_role_id (set null)"
  reference_data ||--o{ admin_invites : "custom_role_id (set null)"

  employers ||--o{ employer_accreditations : "company_id (cascade)"
  super_admins ||--o{ employer_accreditations : "decided_by (set null)"
  employers ||--o{ employer_documents : "company_id (cascade)"
  employer_accreditations ||--o{ employer_documents : "accreditation_id (set null)"
  super_admins ||--o{ employer_documents : "reviewed_by (set null)"
  employers ||--o{ employer_document_petitions : "company_id (cascade)"
  employer_accreditations ||--o{ employer_document_petitions : "accreditation_id (set null)"
  super_admins ||--o{ employer_document_petitions : "decided_by (set null)"

  employers ||--o{ job_vacancies : "company_id (cascade)"
  job_vacancies ||--o{ job_status_history : "job_id (cascade)"
  job_vacancies ||--o{ job_prohibited_flags : "job_id (cascade)"
  job_vacancies ||--o{ job_applications : "job_id (cascade)"

  job_seekers ||--o| resumes : "seeker_id (cascade, 1:1)"
  job_seekers ||--o{ education : "seeker_id (cascade)"
  job_seekers ||--o{ work_experience : "seeker_id (cascade)"
  job_seekers ||--o{ job_applications : "seeker_id (cascade)"
  job_seekers ||--o{ employment_history : "seeker_id (cascade)"
  job_applications ||--o{ application_status_history : "application_id (cascade)"
  job_applications ||--o| employment_history : "application_id (trigger)"

  job_seekers ||--o{ profile_images : "owner_id (seeker-avatar)"
  employers ||--o{ profile_images : "owner_id (employer-logo)"
  auth_user ||--o{ notifications : "user_id (logical)"
  auth_user ||--o| user_preferences : "user_id (logical)"
  auth_user ||--o{ audit_logs : "user_id (logical)"
  super_admins ||--o{ legal_documents : "updated_by (logical)"
```

---

## 2. Domain A — Identity, Better Auth (`auth.*`), Staging & Roles

```mermaid
erDiagram
  auth_user {
    uuid id PK
    text name
    text email UK
    boolean emailVerified
    text image
    text role
    boolean banned
    text banReason
    timestamptz banExpires
    boolean twoFactorEnabled
    timestamptz createdAt
    timestamptz updatedAt
  }

  auth_session {
    uuid id PK
    uuid userId FK
    text token UK
    timestamptz expiresAt
    text ipAddress
    text userAgent
    text impersonatedBy
    timestamptz createdAt
    timestamptz updatedAt
  }

  auth_account {
    uuid id PK
    uuid userId FK
    text accountId
    text providerId
    text password
    text accessToken
    text refreshToken
    text idToken
    timestamptz accessTokenExpiresAt
    timestamptz refreshTokenExpiresAt
    text scope
    timestamptz createdAt
    timestamptz updatedAt
  }

  auth_verification {
    uuid id PK
    text identifier
    text value
    timestamptz expiresAt
    timestamptz createdAt
    timestamptz updatedAt
  }

  auth_twoFactor {
    uuid id PK
    uuid userId FK
    text secret
    text backupCodes
    boolean verified
    integer failedVerificationCount
    timestamptz lockedUntil
  }

  admin_invites {
    uuid user_id PK,FK
    text role
    bigint custom_role_id FK
    jsonb profile
    timestamptz created_at
  }

  pending_signups {
    uuid user_id PK,FK
    text role
    jsonb profile
    timestamptz created_at
  }

  reference_data {
    bigint id PK
    text category UK
    text value UK
    int sort_order
    jsonb details
  }

  super_admins {
    uuid id PK
    text first_name
    text middle_name
    text last_name
    text suffix
    text full_name
    text email UK
    account_status status
    bigint custom_role_id FK
    timestamptz name_changed_at
    timestamptz created_at
    timestamptz updated_at
  }

  job_seekers {
    uuid id PK
    text first_name
    text middle_name
    text last_name
    text suffix
    text full_name
    text email UK
    text phone
    text lot
    text block
    text house_number_unit
    text street_address
    text subdivision_building
    text barangay_district
    text city_municipality
    text province_state
    text postal_code
    text country
    text nationality
    date birthdate
    text headline
    text education_summary
    text experience_summary
    text_arr skills
    text employment_status
    text preferred_position
    text field
    text preferred_location
    account_status status
    timestamptz terms_accepted_at
    text terms_version
    bigint custom_role_id FK
    timestamptz name_changed_at
    timestamptz created_at
    timestamptz updated_at
  }

  employers {
    uuid id PK
    text first_name
    text middle_name
    text last_name
    text suffix
    text full_name
    text email UK
    text phone
    text company_name
    text company_email
    text industry
    text house_number_unit
    text street_address
    text subdivision_building
    text barangay_district
    text city_municipality
    text province_state
    text postal_code
    text country
    text representative_email
    text representative_position
    text representative_phone
    text website
    text description
    text logo_path
    accreditation_status accreditation_status
    text accreditation_remarks
    timestamptz terms_accepted_at
    text terms_version
    account_status status
    bigint custom_role_id FK
    timestamptz name_changed_at
    timestamptz created_at
    timestamptz updated_at
  }

  auth_user ||--o{ auth_session : owns
  auth_user ||--o{ auth_account : owns
  auth_user ||--o{ auth_twoFactor : owns
  auth_user ||--o| admin_invites : staged_for
  auth_user ||--o| pending_signups : staged_for
  reference_data ||--o{ admin_invites : assigns
  reference_data ||--o{ super_admins : tags
  reference_data ||--o{ job_seekers : tags
  reference_data ||--o{ employers : tags
```

---

## 3. Domain B — Employer Accreditation, Documents & Petitions

```mermaid
erDiagram
  employers {
    uuid id PK
    text company_name
    accreditation_status accreditation_status
    text accreditation_remarks
  }

  super_admins {
    uuid id PK
    text full_name
  }

  employer_accreditations {
    uuid id PK
    uuid company_id FK
    accreditation_status status
    text remarks
    uuid decided_by FK
    timestamptz submitted_at
    timestamptz decided_at
  }

  employer_documents {
    uuid id PK
    uuid company_id FK
    uuid accreditation_id FK
    text doc_type
    text file_path
    text file_name
    document_status status
    text remarks
    timestamptz uploaded_at
    uuid reviewed_by FK
    timestamptz reviewed_at
  }

  employer_document_petitions {
    uuid id PK
    uuid company_id FK
    uuid accreditation_id FK
    text doc_type
    text reason
    text status
    text remarks
    uuid decided_by FK
    timestamptz created_at
    timestamptz decided_at
  }

  employers ||--o{ employer_accreditations : submits
  super_admins ||--o{ employer_accreditations : decides
  employers ||--o{ employer_documents : uploads
  employer_accreditations ||--o{ employer_documents : bundles
  super_admins ||--o{ employer_documents : reviews
  employers ||--o{ employer_document_petitions : petitions
  employer_accreditations ||--o{ employer_document_petitions : scopes
  super_admins ||--o{ employer_document_petitions : decides
```

> **Trigger `trg_sync_accreditation_status`**: fires `AFTER INSERT OR UPDATE OF status, remarks ON employer_accreditations` and syncs `employers.accreditation_status` & `employers.accreditation_remarks`. Partial unique index `employer_accreditations_one_pending_uidx` allows at most one `pending` accreditation per company; `employer_document_petitions_one_pending_uidx` allows at most one `pending` petition per `(company_id, doc_type)`.

---

## 4. Domain C — Jobs, Fee Flags, Applications & Seeker Credentials

```mermaid
erDiagram
  employers {
    uuid id PK
    text company_name
  }

  job_vacancies {
    uuid id PK
    uuid company_id FK
    text title
    text field
    text office
    text location
    text employment_type
    text work_arrangement
    numeric salary_min
    numeric salary_max
    text description
    text requirements
    text benefits
    int vacancies
    date deadline
    text instructions
    text_arr tags
    text_arr skills
    job_status status
    text remarks
    timestamptz created_at
    timestamptz updated_at
    timestamptz published_at
    timestamptz closed_at
    timestamptz archived_at
  }

  job_status_history {
    bigint id PK
    uuid job_id FK
    job_status status
    text remarks
    uuid changed_by
    timestamptz changed_at
  }

  job_prohibited_flags {
    uuid id PK
    uuid job_id FK
    text_arr matched_terms
    text_arr source_fields
    text severity
    text resolved
    uuid resolved_by
    timestamptz resolved_at
    timestamptz created_at
  }

  job_seekers {
    uuid id PK
    text full_name
    text_arr skills
  }

  resumes {
    uuid id PK
    uuid seeker_id UK,FK
    text file_path
    text file_name
    timestamptz uploaded_at
  }

  education {
    bigint id PK
    uuid seeker_id FK
    text level
    text school
    text field
    int start_year
    int end_year
  }

  work_experience {
    bigint id PK
    uuid seeker_id FK
    text company
    text position
    date start_date
    date end_date
    text description
  }

  job_applications {
    uuid id PK
    uuid job_id FK
    uuid seeker_id FK
    application_status status
    text employer_notes
    timestamptz interview_at
    text interview_instructions
    timestamptz applied_at
    timestamptz updated_at
  }

  application_status_history {
    bigint id PK
    uuid application_id FK
    application_status status
    text remarks
    uuid changed_by
    timestamptz changed_at
  }

  employment_history {
    uuid id PK
    uuid application_id UK,FK
    uuid seeker_id FK
    text employer_name
    text position
    date start_date
    date end_date
    boolean is_current
    timestamptz created_at
  }

  employers ||--o{ job_vacancies : posts
  job_vacancies ||--o{ job_status_history : logs
  job_vacancies ||--o{ job_prohibited_flags : flags
  job_vacancies ||--o{ job_applications : receives
  job_seekers ||--o| resumes : uploads
  job_seekers ||--o{ education : lists
  job_seekers ||--o{ work_experience : lists
  job_seekers ||--o{ job_applications : submits
  job_applications ||--o{ application_status_history : logs
  job_applications ||--o| employment_history : triggers
  job_seekers ||--o{ employment_history : tracks
```

> **Trigger `record_accepted_employment`**: fires `AFTER INSERT OR UPDATE OF status ON job_applications`. When status transitions to `'Accepted'` or `'Placed'`, closes any prior `is_current = true` row for the seeker and inserts/reactivates `employment_history`. When status transitions to `'Terminated'`, sets `is_current = false` and `end_date = current_date`.

---

## 5. Domain D — System, Media, Audit, Preferences & Legal

```mermaid
erDiagram
  profile_images {
    uuid owner_id PK
    text kind PK
    text mime
    bytea bytes
    timestamptz updated_at
  }

  notifications {
    bigint id PK
    uuid user_id
    text type
    text title
    text message
    text link
    boolean is_read
    timestamptz created_at
  }

  audit_logs {
    bigint id PK
    uuid user_id
    text action
    text entity
    text entity_id
    jsonb details
    timestamptz created_at
  }

  user_preferences {
    uuid user_id PK
    boolean application_updates
    boolean community_announcements
    timestamptz updated_at
  }

  legal_documents {
    text key PK
    text body
    timestamptz updated_at
    uuid updated_by
  }

  schema_migrations {
    text name PK
    timestamptz applied_at
  }

  auth_verification {
    uuid id PK
    text identifier
    text value
    timestamptz expiresAt
    timestamptz createdAt
    timestamptz updatedAt
  }
```

---

## 6. Enum & Constraint Reference

| Enum / Object | Values / Rules |
| --- | --- |
| `user_role` | `'super-admin'`, `'employer'`, `'job-seeker'` |
| `account_status` | `'active'`, `'inactive'` (role-move stale marker), `'suspended'` |
| `job_status` | `'draft'`, `'pending'`, `'approved'`, `'rejected'`, `'published'`, `'closed'`, `'archived'` |
| `application_status` | `'Applied'`, `'Under Review'`, `'Interview'`, `'Accepted'`, `'Rejected'`, `'Placed'`, `'Terminated'` |
| `accreditation_status` | `'none'`, `'pending'`, `'approved'`, `'rejected'`, `'resubmission'`, `'revoked'` |
| `document_status` | `'pending'`, `'verified'`, `'rejected'`, `'missing'` |
| `profile_images` | `kind in ('seeker-avatar','employer-logo')`, `mime in ('image/png','image/jpeg','image/webp')`, max 2 MB |
| `job_vacancies` | `work_arrangement in ('On-site','Remote / Work from home','Hybrid')`, `salary_min <= salary_max` |
