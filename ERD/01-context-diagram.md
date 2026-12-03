# 01 — System Context & Architecture Diagram

Visual overview of **JobLinked (PESO Santa Maria, Bulacan)** across user roles, frontend SPA, Express API, PostgreSQL database, disk storage, and external services.

---

## 1. Level-0 System Context Diagram

```mermaid
flowchart TB
  classDef actor fill:#EFF6FF,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A
  classDef system fill:#0F172A,stroke:#38BDF8,stroke-width:3px,color:#F8FAFC
  classDef ext fill:#FFFBEB,stroke:#D97706,stroke-width:2px,color:#78350F
  classDef store fill:#ECFDF5,stroke:#059669,stroke-width:2px,color:#064E3B

  Guest["Public Visitor / Guest<br/>(Browse jobs, employers, FAQ, legal, register)"]:::actor
  Seeker["Job Seeker<br/>(Profile, resume, AI job match, apply, track)"]:::actor
  Employer["Employer<br/>(Accreditation, docs, job posts, applicants)"]:::actor
  Admin["PESO Super Admin<br/>(Full or custom-role tagged oversight)"]:::actor

  subgraph Platform["JobLinked Platform (Santa Maria, Bulacan PESO)"]
    System["JobLinked Web & API System<br/>React/Vite SPA + Express 4 API + Better Auth"]:::system
  end

  PG[("PostgreSQL Database<br/>auth schema + public schema<br/>(Profiles, Jobs, Apps, Images, Audit)")]:::store
  Disk[("Local File Storage<br/>server/uploads/<br/>(Resumes & Accreditation Docs)")]:::store

  Turnstile["Cloudflare Turnstile<br/>(Bot / CAPTCHA challenge)"]:::ext
  SMTP["SMTP Mail Server<br/>(Nodemailer auth, invites & best-effort notifications)"]:::ext
  OpenRouter["OpenRouter / LLM API<br/>(AI Help chat & AI Job Match ranking)"]:::ext
  Supa["Legacy Supabase Auth<br/>(Optional dual-window bearer fallback)"]:::ext

  Guest -->|"HTTPS: Public routes, signup, resume PDF/DOCX gen"| System
  Seeker -->|"HTTPS + Cookie: Profile, applications, AI match, help"| System
  Employer -->|"HTTPS + Cookie: Docs, petitions, job posts, hiring"| System
  Admin -->|"HTTPS + Cookie: Accreditations, moderation, reports, RBAC"| System

  System <-->|"pg Pool (max 20) & Kysely Pool (max 10)"| PG
  System <-->|"multer disk write + authenticated file stream"| Disk
  System <-->|"POST siteverify (x-captcha-response)"| Turnstile
  System -->|"Async best-effort SMTP: Verify, Reset, Invite, opted-in Application & Announcement Emails"| SMTP
  System <-->|"HTTPS POST /chat/completions (10s/15s timeout)"| OpenRouter
  System -.->|"Optional fallback: auth.getUser(token) / logout"| Supa
```

---

## 2. Full-Stack System Layers (Frontend ↔ Backend ↔ Database)

```mermaid
flowchart LR
  classDef fe fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
  classDef mw fill:#F5F3FF,stroke:#7C3AED,color:#4C1D95
  classDef rt fill:#ECFDF5,stroke:#059669,color:#064E3B
  classDef svc fill:#FFF7ED,stroke:#EA580C,color:#7C2D12
  classDef db fill:#F1F5F9,stroke:#334155,color:#0F172A

  subgraph FE["Frontend SPA (React + Vite + StaticUrlRouter)"]
    Pages["Feature Portals<br/>public-site · auth · job-seeker · employer · super-admin"]:::fe
    AuthCtx["AuthProvider + ProtectedRoute<br/>(useSession, role & needsProvisioning gate)"]:::fe
    FeSvcs["src/shared/services/*<br/>(auth, jobs, applications, documents, admin, ai, account)"]:::fe
    ApiClient["api.js + authClient<br/>(10s identity-keyed GET cache, credentials: include, 401 settleAuth)"]:::fe
  end

  subgraph BE["Backend API (Express — server/src/app.js)"]
    SecMW["Security & Observability Stack<br/>helmet · compression · cors · requestId · requestLog · metrics"]:::mw
    AuthMW["attachPrincipal + Rate Limiters<br/>(authLimiter, uploadLimiter, apiLimiter)"]:::mw
    BA["Better Auth Handler (/api/auth/*)<br/>admin · twoFactor (TOTP) · captcha (Turnstile)"]:::mw
    Routes["15 Express Routers (/api/*)<br/>auth · jobs · applications · profiles · admin* · ai · aiMatch · account · reports · resumes · legal · notifications · reference"]:::rt
    DomainSvc["Domain & Infra Helpers<br/>resolveRole · requirePermission · jobFeeFilter · aiProvider · score.js · matchCache · upload.js · resumeDoc · mailer"]:::svc
  end

  subgraph DATA["Persistence & External"]
    PG[("PostgreSQL<br/>auth.* (5 tables)<br/>public.* (20 tables)")]:::db
    FS[("Disk: server/uploads/<br/>resumes/ & documents/")]:::db
    EXT["External APIs<br/>Turnstile · SMTP · OpenRouter"]:::db
  end

  Pages --> AuthCtx
  Pages --> FeSvcs
  AuthCtx --> ApiClient
  FeSvcs --> ApiClient
  ApiClient -->|"HTTP JSON / FormData / Blob"| SecMW
  SecMW --> AuthMW
  AuthMW --> BA
  AuthMW --> Routes
  BA --> DomainSvc
  Routes --> DomainSvc
  DomainSvc --> PG
  DomainSvc --> FS
  DomainSvc --> EXT
```

---

## Key Architectural Boundaries

| Boundary | Mechanism | Source Reference |
| --- | --- | --- |
| **Session & Identity** | Better Auth HTTP-only cookie (`better-auth.session_token`) + optional legacy Supabase bearer fallback | [server/src/auth.js](file:///e:/code_ni_hans/peso_project/server/src/auth.js), [server/src/ba.js](file:///e:/code_ni_hans/peso_project/server/src/ba.js) |
| **Client Routing** | `StaticUrlRouter` keeps address bar static while preserving browser history and tab reload state | [src/App.jsx](file:///e:/code_ni_hans/peso_project/src/App.jsx) |
| **Request Admission** | `attachPrincipal` runs before `authLimiter`, `uploadLimiter`, `apiLimiter`, and `express.json({ limit: '1mb' })` | [server/src/app.js](file:///e:/code_ni_hans/peso_project/server/src/app.js) |
| **RBAC & Custom Roles** | 3 base role tables (`job_seekers`, `employers`, `super_admins`) + `reference_data` (`custom_role`) permission bundles | [server/src/middleware/permissions.js](file:///e:/code_ni_hans/peso_project/server/src/middleware/permissions.js) |
| **File Storage Split** | Small avatars/logos (<= 2 MB) stored as `bytea` in `public.profile_images`; resumes & accreditation docs stored on disk under `server/uploads/` with magic-byte validation | [server/src/upload.js](file:///e:/code_ni_hans/peso_project/server/src/upload.js) |
