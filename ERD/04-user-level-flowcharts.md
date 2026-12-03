# 04 — User-Level Flowcharts (`job-seeker`, `employer`, `super-admin`)

End-to-end user journeys, gates, and state transitions for all three portal roles plus shared authentication entry.

---

## 0. Shared Entry, Authentication & Portal Routing

```mermaid
flowchart TD
  classDef pub fill:#F1F5F9,stroke:#475569,color:#0F172A
  classDef auth fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
  classDef gate fill:#FFFBEB,stroke:#D97706,color:#78350F
  classDef js fill:#ECFDF5,stroke:#059669,color:#064E3B
  classDef emp fill:#F0FDF4,stroke:#16A34A,color:#14532D
  classDef adm fill:#F5F3FF,stroke:#7C3AED,color:#4C1D95

  Start(["Visitor arrives at SPA<br/>(StaticUrlRouter)"]):::pub --> RouteType{"PublicRoute or<br/>ProtectedRoute?"}:::gate
  RouteType -->|"PublicRoute (/, /jobs, /register)"| DestroySess["Sign out active session (ADR-021)<br/>unless password recovery hash"]:::pub
  DestroySess --> GuestView["Browse public jobs, employers,<br/>FAQ, legal docs, or Resume Generator"]:::pub
  GuestView -->|"Click Apply on /jobs/:id"| SaveIntent["Save applyIntent -> /login"]:::auth

  RouteType -->|"/login"| LoginForm["Enter email + password + Turnstile"]:::auth
  LoginForm -->|"POST /api/auth/sign-in/email"| Verified{"Email verified &<br/>creds valid?"}:::gate
  Verified -->|No: EMAIL_NOT_VERIFIED| Resend["Show VerificationResend<br/>(60s rate-limited)"]:::auth
  Verified -->|Yes| Has2FA{"twoFactorEnabled?"}:::gate
  Has2FA -->|Yes| MfaForm["Enter 6-digit TOTP or Backup Code<br/>(/two-factor/verify-totp)"]:::auth
  Has2FA -->|No| FetchMe["GET /api/auth/me<br/>(tokenAuth -> resolveRole)"]:::auth
  MfaForm --> FetchMe

  FetchMe -->|"403/404 unprovisioned"| CompReg["/complete-registration<br/>POST /api/auth/provision<br/>(merge admin_invites / pending_signups)"]:::auth
  CompReg --> RoleSwitch
  FetchMe -->|"status !== active"| Blocked["403 Suspended / Deactivated"]:::gate
  FetchMe -->|"active role resolved"| RoleSwitch{"Resolved Role?"}:::gate

  RoleSwitch -->|"job-seeker"| JSPortal["/job-seeker Portal<br/>(or consume applyIntent -> /job-seeker/jobs/:id)"]:::js
  RoleSwitch -->|"employer"| EmpPortal["/employer Portal"]:::emp
  RoleSwitch -->|"super-admin"| AdminCheck{"auth.user.role ===<br/>super-admin?"}:::gate
  AdminCheck -->|Yes| AdmPortal["/super-admin Portal"]:::adm
  AdminCheck -->|No| Blocked
```

---

## 1. Job Seeker Flow (`job-seeker`)

```mermaid
flowchart TD
  classDef step fill:#ECFDF5,stroke:#059669,color:#064E3B
  classDef gate fill:#FFFBEB,stroke:#D97706,color:#78350F
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A
  classDef ai fill:#F5F3FF,stroke:#7C3AED,color:#4C1D95

  Reg(["/register/job-seeker<br/>3-Step Form"]):::step -->|"Step 1-3: Personal, Address (Santa Maria),<br/>Background + RA 10173 Consent + Turnstile"| SignUp["signUp() -> auth.user<br/>+ POST /api/auth/pending-signup"]:::step
  SignUp --> EmailWait["Verify email via /auth/callback<br/>then Sign In -> provision job_seekers + education"]:::step
  EmailWait --> Dash["/job-seeker<br/>Overview Dashboard"]:::step

  Dash --> Prof["/job-seeker/profile<br/>Edit profile, skills, avatar (<=2MB),<br/>education, work_experience"]:::step
  Prof --> ResumeChoice{"Resume Action?"}:::gate
  ResumeChoice -->|"Upload PDF/DOC/DOCX"| UpRes["POST /api/files/resumes<br/>(magic-byte check -> 1:1 resumes)"]:::step
  ResumeChoice -->|"Generate Resume"| GenRes["POST /api/resumes/generate<br/>(stateless PDF / DOCX download)"]:::step

  Dash --> Browse["/job-seeker/jobs<br/>Filter by barangay, field, arrangement, exp"]:::step
  Dash --> Saved["/job-seeker/saved<br/>Bookmark jobs locally"]:::step
  Browse --> AIHelp["AI Help Drawer<br/>POST /api/ai/help"]:::ai
  Browse --> MatchAsk{"Use AI Job Match?"}:::gate
  MatchAsk -->|Yes| AIMatch["POST /api/ai/job-match<br/>(OpenRouter rank or deterministic score.js)"]:::ai
  MatchAsk -->|No| Detail["/job-seeker/jobs/:jobId<br/>View Vacancy & Company"]:::step
  AIMatch --> Detail

  Detail --> ApplyBtn["Click Apply<br/>POST /api/applications"]:::step
  ApplyBtn --> DeadlineChk{"Published &<br/>deadline >= today &<br/>not duplicate?"}:::gate
  DeadlineChk -->|No| ApplyErr["400 Deadline passed /<br/>409 Already applied"]:::gate
  DeadlineChk -->|Yes| AppCreated[("job_applications = Applied<br/>Notify employer in-app + best-effort email (opt-in; no PII)")]:::db

  AppCreated --> Track["/job-seeker/applications<br/>Track Status & Interview Instructions"]:::step
  Track --> StatusMove{"Employer / Admin changes status<br/>Best-effort email if application_updates enabled"}:::gate
  StatusMove -->|"Under Review / Interview"| Track
  StatusMove -->|"Rejected"| DoneRej["Application Closed (Rejected)"]:::db
  StatusMove -->|"Accepted / Placed"| EmpTrig["Trigger: record_accepted_employment()<br/>writes employment_history (is_current=true)"]:::db
  EmpTrig --> EmpView["/job-seeker/employment<br/>Active & Past Employment Records"]:::step
  EmpTrig -->|"Later: Terminated"| EmpEnd["Trigger sets is_current=false, end_date"]:::db

  Prof --> AcctSec["Account Overview:<br/>2FA TOTP, Revoke Sessions,<br/>Notification Prefs, Export JSON, DELETE /account"]:::step
```

---

## 2. Employer Flow (`employer`)

```mermaid
flowchart TD
  classDef step fill:#F0FDF4,stroke:#16A34A,color:#14532D
  classDef gate fill:#FFFBEB,stroke:#D97706,color:#78350F
  classDef err fill:#FEF2F2,stroke:#DC2626,color:#7F1D1D
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A

  Reg(["/register/employer<br/>Company & Representative Steps"]):::step -->|"Consent + Turnstile"| SignUp["signUp() -> auth.user<br/>+ POST /api/auth/pending-signup"]:::step
  SignUp --> Verify["Verify email -> Sign In<br/>-> provision employers + initial pending accreditation"]:::step
  Verify --> Dash["/employer<br/>Employer Dashboard & KPIs"]:::step

  Dash --> CompProf["/employer/company<br/>Edit company details, upload logo (<=2MB),<br/>2FA, sessions, export/erasure"]:::step
  Dash --> AccPage["/employer/accreditation & /employer/status"]:::step

  AccPage --> DocLoop["Upload up to 9 DOC_TYPES<br/>POST /api/documents (magic-byte validated)"]:::step
  AccPage --> PetFlow["Missing doc? Submit Petition<br/>POST /api/petitions (reason >= 10 chars)"]:::step
  DocLoop --> SubmitAcc["Submit / Resubmit Accreditation<br/>POST /api/accreditations -> pending"]:::step
  PetFlow --> SubmitAcc

  SubmitAcc --> PesoDecision{"PESO Super Admin<br/>Accreditation Review"}:::gate
  PesoDecision -->|"resubmission / rejected / revoked"| FixDocs["Read accreditation_remarks;<br/>Re-upload docs or petition"]:::err
  FixDocs --> SubmitAcc
  PesoDecision -->|"approved (trigger syncs employers)"| Approved["Accreditation Approved"]:::db

  Dash --> JobMgmt["/employer/job-posts<br/>Create / Edit / Duplicate Job Vacancy"]:::step
  JobMgmt --> FeeCheck{"jobFeeFilter.js<br/>scanJob()"}:::gate
  FeeCheck -->|"FEE_BLOCK_TERMS match"| Blocked["422 FEE_POLICY_BLOCKED<br/>Cannot save"]:::err
  FeeCheck -->|"Save as Draft"| Draft[("job_vacancies.status = draft")]:::db
  FeeCheck -->|"Publish requested"| IsAcc{"accreditation_status<br/>=== approved?"}:::gate
  IsAcc -->|No| DraftOnly["403 ACCREDITATION_REQUIRED<br/>Save as draft until approved"]:::err
  IsAcc -->|Yes| IsHeld{"FEE_HOLD_TERMS<br/>match?"}:::gate
  IsHeld -->|Yes| Held[("status = pending +<br/>job_prohibited_flags (held)<br/>Await PESO review")]:::gate
  IsHeld -->|No| Live[("status = published<br/>Notify admins + matching seekers")]:::db

  Live --> Apps["/employer/applicants<br/>New-application email attempt (opt-in); review applicants"]:::step
  Apps --> AppAction["POST /api/applications/:id/status<br/>Under Review / Interview (+date/notes) /<br/>Accepted / Rejected / Placed / Terminated"]:::step
  AppAction -->|"Accepted / Placed / Terminated"| EmpTrack["/employer/employees<br/>View employment_history records"]:::step
```

---

## 3. Super Admin Flow (`super-admin`)

```mermaid
flowchart TD
  classDef adm fill:#F5F3FF,stroke:#7C3AED,color:#4C1D95
  classDef gate fill:#FFFBEB,stroke:#D97706,color:#78350F
  classDef perm fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A

  Inv(["Existing Full/Permitted Admin:<br/>POST /api/admin/users/invite"]):::adm -->|"Creates auth.user (role=super-admin)<br/>+ public.admin_invites + sends reset link"| Accept["Invited Admin opens /reset-password?token=...<br/>Sets password -> Signs in -> provision super_admins"]:::adm
  Accept --> RBAC{"custom_role_id<br/>assigned?"}:::gate
  RBAC -->|"null (Break-glass System Admin)"| FullAccess["Full Access to All Admin Routes & Pages"]:::adm
  RBAC -->|"custom_role_id set"| PermGate["requirePermission(...) checks<br/>reference_data.details.permissions[]"]:::gate

  FullAccess --> Hub["/super-admin Overview<br/>Stats, Profile, Notifications, AI Help"]:::adm
  PermGate --> Hub

  Hub -->|"accreditation.manage"| AccRev["/super-admin/accreditation<br/>Verify/Reject Docs · Approve/Reject Petitions ·<br/>Approve/Resubmission/Reject/Revoke Accreditations"]:::perm
  Hub -->|"jobs.manage"| JobMod["/super-admin/job-posts<br/>Review Held Fee Flags · Clear & Publish ·<br/>Edit / Unpublish / Reject Vacancies"]:::perm
  Hub -->|"users.manage"| UserMgmt["/super-admin/users<br/>Filter Users · Suspend/Activate · Invite ·<br/>Assign Custom Role (not self, not last break-glass) ·<br/>Cross-table Role Move · Force Sign-Out · Reset Password"]:::perm
  Hub -->|"roles.manage"| RoleMgmt["Role Management (inside Settings/Users)<br/>CRUD custom_role bundles (cannot grant unheld keys)"]:::perm
  Hub -->|"settings.manage"| SysSet["/super-admin/settings<br/>Manage reference_data (job_field, skill, etc.)<br/>Edit legal_documents (privacy, terms)"]:::perm
  Hub -->|"reports.view"| Reports["/super-admin/reports<br/>Export CSV (RFC 4180 + formula-safe)<br/>Applicants, Vacancies, Placements, Barangay, Monthly"]:::perm
  Hub -->|"notifications.send"| Bcast["/super-admin/broadcast<br/>In-app + best-effort email to opted-in active users"]:::perm
  Hub -->|"logs.view"| Logs["/super-admin/logs<br/>Inspect audit_logs"]:::perm
  Hub -->|"directory view"| Oversights["/super-admin/applications &<br/>/super-admin/employment-tracking"]:::perm

  AccRev --> AuditDB[("audit_logs + notifications")]:::db
  JobMod --> AuditDB
  UserMgmt --> AuditDB
  RoleMgmt --> AuditDB
  SysSet --> AuditDB
  Bcast --> AuditDB
```

---

## Permission Keys Catalog (`reference_data` `custom_role`)

Defined in [server/src/routes/admin-reference.js](file:///e:/code_ni_hans/peso_project/server/src/routes/admin-reference.js):

| Permission Key | Label | Gated Capabilities |
| --- | --- | --- |
| `dashboard.view` | View Directory | Stats, companies, applications, employees, seeker credentials |
| `accreditation.manage` | Manage Accreditations | View/decide employer accreditations, documents, petitions |
| `jobs.manage` | Manage Job Posts | View/edit/publish/unpublish jobs and clear prohibited fee flags |
| `users.manage` | Manage Users | List/update users, invite, suspend, role move, assign custom role, revoke sessions |
| `roles.manage` | Manage Roles | Create/update/delete `custom_role` permission bundles |
| `reports.view` | View Reports | Preview and export CSV reports |
| `logs.view` | View Audit Logs | Read `audit_logs` |
| `notifications.send` | Send System Notifications | Broadcast announcements |
| `settings.manage` | Manage Settings | Manage `reference_data` vocabularies and `legal_documents` |
