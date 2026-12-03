# 02 — Data Flow Diagrams (DFD)

Data movement from browser inputs through middleware, domain services, external providers, PostgreSQL stores, and disk storage.

---

## 1. DFD Level 1 — Entire Platform Data Flow

```mermaid
flowchart LR
  classDef ent fill:#EFF6FF,stroke:#1D4ED8,color:#1E3A8A
  classDef proc fill:#ECFDF5,stroke:#059669,color:#064E3B
  classDef store fill:#F1F5F9,stroke:#334155,color:#0F172A
  classDef ext fill:#FFFBEB,stroke:#D97706,color:#78350F

  Visitor(["Public Visitor"]):::ent
  Seeker(["Job Seeker"]):::ent
  Employer(["Employer"]):::ent
  Admin(["PESO Super Admin"]):::ent

  P1(["P1: Auth, 2FA &<br/>Account Provisioning"]):::proc
  P2(["P2: Profiles, Resumes &<br/>Employer Accreditation"]):::proc
  P3(["P3: Job Vacancies &<br/>Fee Policy Filter"]):::proc
  P4(["P4: AI Job Match &<br/>Role-Scoped Help"]):::proc
  P5(["P5: Applications &<br/>Employment Tracking"]):::proc
  P6(["P6: Admin RBAC, Reports,<br/>Broadcast & RA 10173"]):::proc

  D1[("D1: auth.*<br/>user, session, account,<br/>verification, twoFactor")]:::store
  D2[("D2: Role & Staging<br/>job_seekers, employers,<br/>super_admins, pending_signups,<br/>admin_invites")]:::store
  D3[("D3: Accreditation & Media<br/>employer_accreditations,<br/>employer_documents, petitions,<br/>resumes, profile_images")]:::store
  D4[("D4: Jobs & Vocab<br/>job_vacancies, job_status_history,<br/>job_prohibited_flags, reference_data")]:::store
  D5[("D5: Apps & History<br/>job_applications,<br/>application_status_history,<br/>education, work_experience,<br/>employment_history")]:::store
  D6[("D6: System & Legal<br/>notifications, audit_logs,<br/>user_preferences, legal_documents")]:::store
  D7[("D7: Disk Storage<br/>server/uploads/resumes/<br/>server/uploads/documents/")]:::store

  Turnstile["Cloudflare Turnstile"]:::ext
  SMTP["SMTP Mailer<br/>Auth, invites & best-effort notifications"]:::ext
  LLM["OpenRouter LLM"]:::ext

  Visitor -->|"Signup payload, login, captcha token"| P1
  Visitor -->|"Resume JSON (stateless)"| P2
  Visitor -->|"Filter query (location, field, arrangement)"| P3

  Seeker -->|"Credentials, 2FA TOTP"| P1
  Seeker -->|"Profile patch, avatar, resume PDF/DOCX"| P2
  Seeker -->|"Preference prompt + candidateIds"| P4
  Seeker -->|"Apply (job_id), view status"| P5
  Seeker -->|"Preferences, export, erase confirm"| P6

  Employer -->|"Credentials, 2FA TOTP"| P1
  Employer -->|"Company profile, logo, 9 doc types, petitions"| P2
  Employer -->|"Job payload (draft / publish / status)"| P3
  Employer -->|"Status update + interview details"| P5
  Employer -->|"Help messages"| P4

  Admin -->|"Invite user, role move, custom role, password reset"| P6
  Admin -->|"Approve/reject accreditations, docs, petitions"| P2
  Admin -->|"Clear held jobs, publish/unpublish"| P3
  Admin -->|"CSV report export, broadcast, legal docs, vocab"| P6

  P1 <-->|"Verify captcha token"| Turnstile
  P1 -->|"Verification, reset, existing-account email"| SMTP
  P1 <-->|"Session, TOTP, password hash"| D1
  P1 <-->|"Park/claim pending_signups & admin_invites; resolveRole"| D2

  P2 <-->|"Profile & logo bytes"| D3
  P2 <-->|"Save/stream validated files (magic bytes)"| D7
  P2 -->|"Audit & admin/employer notifications"| D6

  P3 <-->|"Validate skills/field, write vacancy & flags"| D4
  P3 -->|"Check accreditation_status = approved"| D2
  P3 -->|"Notify matching seekers & admins"| D6

  P4 <-->|"Read seeker skills & published jobs"| D2
  P4 <-->|"Read candidate jobs"| D4
  P4 <-->|"Public job JSON + preference prompt (no PII)"| LLM

  P5 <-->|"Atomic deadline check + status history + trigger"| D5
  P5 -->|"Read published job & company"| D4
  P5 -->|"In-app notifications; application_updates preference"| D6
  P5 -->|"Opted-in best-effort status-change / new-application email"| SMTP

  P6 -->|"Invite + opted-in best-effort system-announcement email"| SMTP
  P6 <-->|"RBAC tags, reference_data"| D2
  P6 <-->|"Query reports, anonymize on DELETE /account"| D5
  P6 <-->|"Read/write logs, broadcasts, prefs, legal"| D6
```

---

## 2. DFD Level 2 — Auth, Signup Staging & Provisioning Flow

```mermaid
flowchart TD
  classDef step fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A
  classDef gate fill:#FFFBEB,stroke:#D97706,color:#78350F

  U["User Browser<br/>(Register / Login / Invite Link)"] -->|"POST /api/auth/sign-up/email + x-captcha-response"| BA["Better Auth Handler<br/>(ba.js: captcha, passwordPolicy, bcrypt)"]:::step
  BA -->|"Insert unverified user + account"| AU[("auth.user & auth.account")]:::db
  BA -->|"Async backgroundTasks"| Mail["mailer.js -> SMTP<br/>(Verify email / Reset / Existing account)"]:::gate
  U -->|"POST /api/auth/pending-signup<br/>(userId, email, role, profile)"| PS["routes/auth.js<br/>(verify unverified auth.user)" ]:::step
  PS -->|"Upsert profile JSONB"| PST[("public.pending_signups")]:::db

  Mail -.->|"User clicks /auth/callback?token=..."| Verify["GET /api/auth/verify-email<br/>sets emailVerified = true"]:::step
  Verify --> Login["POST /api/auth/sign-in/email"]:::step
  Login -->|"twoFactorEnabled?"| TOTP{"2FA Enabled?"}:::gate
  TOTP -->|Yes| Verify2FA["POST /api/auth/two-factor/verify-totp<br/>or verify-backup-code"]:::step
  TOTP -->|No| Cookie["Session Cookie Set<br/>(auth.session)"]:::db
  Verify2FA --> Cookie

  Cookie --> Me["GET /api/auth/me<br/>(tokenAuth -> resolveRole)"]:::step
  Me -->|"No role row yet (403/404)"| Comp["/complete-registration<br/>POST /api/auth/provision"]:::step
  Comp -->|"Check admin_invites first,<br/>then pending_signups, then body"| ProvTx["Transaction:<br/>Insert job_seekers / employers / super_admins<br/>+ optional education + accreditation<br/>+ delete staging row"]:::step
  ProvTx --> RoleTbl[("public.job_seekers /<br/>employers / super_admins")]:::db
```

---

## 3. DFD Level 2 — Job Publishing, Fee Filter & AI Matching Flow

```mermaid
flowchart LR
  classDef emp fill:#ECFDF5,stroke:#059669,color:#064E3B
  classDef sec fill:#FEF2F2,stroke:#DC2626,color:#7F1D1D
  classDef ai fill:#F5F3FF,stroke:#7C3AED,color:#4C1D95
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A

  Emp["Employer Job Form"] -->|"POST /api/jobs"| Vocab["vocabulary.js<br/>(canonicalize field & skills)"]:::emp
  Vocab --> FeeScan["jobFeeFilter.js scanJob()<br/>(normalize spaced letters)"]:::sec

  FeeScan -->|"FEE_BLOCK_TERMS match"| Block["422 FEE_POLICY_BLOCKED<br/>(No DB write)"]:::sec
  FeeScan -->|"Clean + status=published"| AccGate{"employers.accreditation_status<br/>=== 'approved'?"}:::sec
  AccGate -->|No| RejectAcc["403 ACCREDITATION_REQUIRED<br/>(Save as draft instead)"]:::sec
  AccGate -->|Yes| PubTx["TX: insert job_vacancies ('published')<br/>+ job_status_history"]:::emp

  FeeScan -->|"FEE_HOLD_TERMS match<br/>+ accredited"| HoldTx["TX: insert job_vacancies ('pending')<br/>+ job_status_history<br/>+ job_prohibited_flags ('held')"]:::sec

  PubTx --> NotifySeek["Notify matching job_seekers<br/>(skills array overlap &&)"]:::db
  HoldTx --> AdminReview["Super Admin: /super-admin/job-posts<br/>POST /api/admin/jobs/:id/publish"]:::emp
  AdminReview -->|"Resolve flag ('cleared')"| PubTx

  PubTx --> JobsDB[("public.job_vacancies")]:::db

  Seeker["Job Seeker AI Match"] -->|"POST /api/ai/job-match<br/>(prompt + candidateIds <= 3000)"| Cache{"matchCache<br/>hit?"}:::ai
  Cache -->|Yes| Out["Return cached ranking + reasons"]:::ai
  Cache -->|No| Pool["Load seeker skills/location +<br/>published candidate jobs"]:::db
  JobsDB --> Pool
  Pool --> Det["score.js rankPool()<br/>(deterministic fallback + top 30 pool)"]:::ai
  Det -->|"Public job fields only<br/>(no seeker PII)"| OR["OpenRouter /chat/completions"]:::ai
  OR -->|"JSON [{jobId, reason}]"| Parse["parseModelRanking()<br/>(cap reasons, keep live ids)"]:::ai
  OR -->|"Timeout / 5xx / unconfigured"| Det
  Parse --> Out
```

---

## 4. DFD Level 2 — Application & Employment History Trigger Flow

```mermaid
flowchart LR
  classDef proc fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A
  classDef trig fill:#FFFBEB,stroke:#D97706,color:#78350F

  Seeker["Job Seeker"] -->|"POST /api/applications {job_id}"| Guard["Atomic INSERT...SELECT WHERE EXISTS<br/>(status='published' AND deadline >= current_date)"]:::proc
  Guard -->|"Unique (job_id, seeker_id)"| Apps[("job_applications")]:::db
  Guard -->|"Notify company_id (no PII)"| Notif[("notifications")]:::db

  Emp["Employer / Admin"] -->|"POST /api/applications/:id/status<br/>(Under Review, Interview, Accepted,<br/>Rejected, Placed, Terminated)"| Tx["Transaction:<br/>UPDATE job_applications<br/>+ INSERT application_status_history"]:::proc
  Tx --> Apps
  Tx --> AppHist[("application_status_history")]:::db
  Tx -->|"Notify seeker_id"| Notif

  Apps -->|"AFTER INSERT OR UPDATE OF status"| Trig["DB Trigger:<br/>record_accepted_employment()"]:::trig
  Trig -->|"status in (Accepted, Placed)"| EmpHistIns["Close prior is_current=true row;<br/>Insert/reactivate employment_history (is_current=true)"]:::db
  Trig -->|"status = Terminated"| EmpHistEnd["Set is_current=false, end_date=current_date"]:::db
```
