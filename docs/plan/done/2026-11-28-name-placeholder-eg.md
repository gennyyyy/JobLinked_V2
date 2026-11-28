# Plan — Super-admin name parts (Task 1) + "e.g." name placeholders everywhere (Task 2)

**Date:** 2026-11-28
**Status:** Awaiting sign-off to dispatch
**Type:** Bounded UI change (Task 1) + UI text change (Task 2)

## Task 1 — TOP PRIORITY: separate super-admin name into parts ✅ DONE (2026-11-28)

Verified: `Profile.email.test.jsx` 6/6 passing, `npm run lint` clean. Full `npm test` has 2 pre-existing failures in `server/src/__tests__/admin.pagination.test.js` caused by commit `220932f` (route SQL gained `, j.id desc`, test regex still expects the old string) — unrelated to this task, left for the route's owner. 

Rewrite the name section of `src/features/super-admin/Profile.jsx` from one "Full Name" field to First / Middle / Last / Suffix fields, matching the job-seeker and employer profiles.

**Trace findings (why this is frontend-only):**
- `super_admins` table already has `first_name, middle_name, last_name, suffix` columns (`db/schema.sql` 120-123). No schema change.
- `PATCH /admin/users/:id` (`server/src/routes/admin-users.js` 185-212) already accepts the four parts, derives `full_name` from them, enforces the ADR-058 30-day name-change window, and permits self-edits of name fields. No API change.
- `auth/me` exposes the parts on the user object (super-admin Dashboard already reads `user?.first_name`).

**Changes in `src/features/super-admin/Profile.jsx` only:**
1. Replace `name` state with `firstName / middleName / lastName / suffix` states, hydrated from `user.first_name` etc. (title-cased for display, same as job-seeker Profile).
2. Render four TextFields in place of Full Name: First Name (required), Middle Name, Last Name (required), Suffix — with the same `e.g.` placeholders as Task 2 page 6.
3. Validation: first and last name required (mirror job-seeker Profile rules).
4. Submit `updateProfile(user.id, { first_name, middle_name, last_name, suffix })` — values trimmed and lowercased client-side (parts are stored lowercase; the admin route does not lowercase server-side, unlike `/seekers/me`).
5. Keep ADR-058 lock: all four fields disabled with `nameLockHelp` while the 30-day window is open.
6. Keep Email, Administrator access panel, tabs untouched.

**Verification:** `npm test`, `npm run lint`; manual: save a name change as super admin, confirm `full_name` in the account menu updates and fields repopulate after reload.

## Task 2 — "e.g." placeholders on every name field ✅ DONE (2026-11-28)

Verified: 17 placeholder edits in 5 files (super-admin Profile placeholders shipped in Task 1). Touched registration/profile suites 22 files / 147 tests passing; `npm run lint` exit 0. Full `npm test` red only on the same 2 pre-existing `admin.pagination.test.js` failures from commit `220932f`.

Every field that collects a name part across registration and profile screens shows an example-style placeholder prefixed with "e.g.", matching the existing convention (`"e.g. HR Manager"`, `"e.g. Santa Maria Logistics Inc."`).

- **In scope:** first, middle, last, suffix fields on registration and profile screens.
- **Out of scope:** email, phone, password, company name, address fields; shared `TextField`/`InputGroupInput` components (already support `placeholder`).
- **Done when:** all listed placeholders render with the "e.g." prefix; `npm test` and `npm run lint` pass.
- **Assumptions confirmed by user:** suffix included; fields with no placeholder today get one.

### Registration (auth feature)

**1. `src/features/auth/JobSeekerPersonalStep.jsx`** — 4 edits
| Field | Current placeholder | New placeholder |
|---|---|---|
| First name | `Juan` | `e.g. Juan` |
| Middle name | `Santos` | `e.g. Santos` |
| Last name | `Dela Cruz` | `e.g. Dela Cruz` |
| Suffix | `Jr., Sr., III` | `e.g. Jr., Sr., III` |

**2. `src/features/auth/EmployerRepresentativeStep.jsx`** — 4 edits
| Field | Current placeholder | New placeholder |
|---|---|---|
| First name | `Maria` | `e.g. Maria` |
| Middle name | `Santos` | `e.g. Santos` |
| Last name | `Reyes` | `e.g. Reyes` |
| Suffix | `Jr., Sr., III` | `e.g. Jr., Sr., III` |

(Position field already has `e.g. HR Manager` — untouched.)

**3. `src/features/auth/CompleteRegistration.jsx`** — 4 edits (adds missing placeholders)
| Field | Current | New |
|---|---|---|
| First name | *(none)* | `e.g. Juan` |
| Middle name | *(none)* | `e.g. Santos` |
| Last name | *(none)* | `e.g. Dela Cruz` |
| Suffix | `Jr., Sr., III, etc.` | `e.g. Jr., Sr., III, etc.` |

### Profile

**4. `src/features/job-seeker/Profile.jsx`** — 4 edits (adds missing placeholders)
| Field | Current | New |
|---|---|---|
| First Name | *(none)* | `e.g. Juan` |
| Middle Name | *(none)* | `e.g. Santos` |
| Last Name | *(none)* | `e.g. Dela Cruz` |
| Suffix | *(none)* | `e.g. Jr., Sr., III` |

**5. `src/features/employer/CompanyProfile.jsx`** — 4 edits in `REPRESENTATIVE_FIELDS` config (lines 36–44)
| Field | Current placeholder | New placeholder |
|---|---|---|
| `first_name` | `Maria` | `e.g. Maria` |
| `middle_name` | `Santos` | `e.g. Santos` |
| `last_name` | `Reyes` | `e.g. Reyes` |
| `suffix` | `Jr., Sr., III` | `e.g. Jr., Sr., III` |

(Company name already has `e.g. Santa Maria Trading` — untouched.)

### Super admin

**6. `src/features/super-admin/Profile.jsx`** — 4 edits, created by Task 1
| Field | Placeholder |
|---|---|
| First Name | `e.g. Juan` |
| Middle Name | `e.g. Santos` |
| Last Name | `e.g. Dela Cruz` |
| Suffix | `e.g. Jr., Sr., III` |

(Task 1 introduces these fields; Task 2's placeholders are baked into it. The `AccountSettings` shared component shows the name read-only — no input, no change.)

## Pages affected (summary)

| # | Page / screen | File | Fields |
|---|---|---|---|
| 1 | **Super admin profile — name parts (Task 1)** | `src/features/super-admin/Profile.jsx` | Full Name → first, middle, last, suffix + placeholders |
| 2 | Job seeker registration — personal step | `src/features/auth/JobSeekerPersonalStep.jsx` | first, middle, last, suffix |
| 3 | Employer registration — representative step | `src/features/auth/EmployerRepresentativeStep.jsx` | first, middle, last, suffix |
| 4 | Complete registration (invited users) | `src/features/auth/CompleteRegistration.jsx` | first, middle, last, suffix |
| 5 | Job seeker profile | `src/features/job-seeker/Profile.jsx` | first, middle, last, suffix |
| 6 | Employer profile — representative tab | `src/features/employer/CompanyProfile.jsx` | first, middle, last, suffix |

**Task 1 = 1 file restructured. Task 2 = 17 placeholder edits across 5 files (page 1's placeholders ship with Task 1). No schema, API, or shared-component changes.**

## Verification

1. `npm test` — registration/profile suites assert on labels and roles, not placeholder text; super-admin Profile suites (if any) must be updated by Task 1.
2. `npm run lint`
3. Manual: super admin saves first/last name and `full_name` updates everywhere (account menu, nav); name fields on all six screens show "e.g. …" placeholders.

## Execution

After explicit sign-off on this plan, dispatch to the `frontend` agent **sequentially**: Task 1 first (plan path + Task 1 scope), verify its result, then dispatch Task 2 (plan path + remaining 5 files). Both touch `super-admin/Profile.jsx` — Task 2 excludes it.
