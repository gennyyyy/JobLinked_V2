# ADR-065: Server-filtered, card-slim job lists

**Status:** Accepted
**Date:** 2026-11-29

## Context

Every jobs-list screen (public bulletin, Browse Jobs, seeker Browse, Saved jobs — all four funnel through `src/shared/components/JobsBrowser.jsx`) loads the **entire published job set** on mount: a serial `for` loop pages through `GET /jobs` up to 30 requests × 100 rows, awaiting each round trip before the next. Every page request also runs a server-side `count(*)`, so one screen fires up to ~60 SQL queries and stacks up to 30 network RTTs before rendering anything.

The payload is the second cost: the list endpoint returns `j.*`, including the full `description`, `requirements`, `benefits`, and `instructions` text blobs, while `JobCard` renders none of them — most bytes sent are bytes discarded. Filters, sorting, and AI-match candidate selection all run client-side over the fully-loaded set, so none of the existing server-side filter capability (`search`, `location`, `employmentType`, `salary`, `skills`) is used.

Postgres is not the bottleneck: `job_vacancies` already carries `status, created_at`, `deadline`, trigram (title/description/location), and skills GIN indexes.

## Decision

1. **Server-filtered pagination replaces the client-side load-all.** `JobsBrowser` makes one request per view in browse mode, mapping every filter to an existing (or newly added) query param. The 30-page loop, its redundant per-page counts, and the client-side filter stack are deleted.
2. **Card-slim rows are an additive opt-in, not a breaking change.** `GET /jobs` and `GET /employers/:id/jobs` accept `fields=card`, which selects only the columns list cards render — plus a server-computed `experience_label` (the parsed `Experience:` line) so the card's experience badge survives without shipping the `requirements` blob. Full rows remain the default and stay available to consumers that need them (employer edit form, seeker dashboard relevance scoring, job detail). `POST /jobs/by-ids` serves Saved jobs with card columns plus `requirements`, so the saved-mode experience filter keeps working on a bounded payload.
3. **Filters move server-side with matching semantics.** `search` extends to cover `company_name` (superset of the old client title+company match); `location` becomes an exact first-comma-part barangay match (identical to the client's current behavior; no existing API caller passes `location`); a new `experience` filter mirrors the client's `Experience:`-line bucketing; `salaryMin`/`salaryMax` implement the client's salary-overlap rule; `field` is an exact match against the `job_field` reference vocabulary (no server-side vocabulary guard — unknown values yield zero rows). Anything without a server equivalent stays client-side (nothing remains in browse mode).
4. **AI matching ranks the current filtered page.** The match endpoint keeps its id-list contract; the client now sends the ids it holds (the visible page) instead of the whole loaded set. **[Amended 2026-11-29: the client fetches the newest 100 filtered jobs at the list API's max page size (`AI_POOL_SIZE`, one request), sends those ids, and renders only the model's picks (`reasons`) — never the whole filtered set. The pager counts the picks: 15 picks = 1 page, 16 = 2. The pool is capped at 100; a larger pool requires accepting the list filters on `POST /ai/job-match` and ranking up to 3,000 server-side.]**
5. **Surfaces that need full text keep full text — deliberately.** The employer `JobPosts` list drops to card rows, and its edit and read-only detail dialogs fetch the full row via `GET /jobs/:id` on open. The admin ledger does the same for its review dialog. The seeker Dashboard stays on full rows entirely: its client-side relevance scoring consumes `description`/`requirements`, it already makes a single request, and porting that scoring server-side is out of scope.
6. **Facet options stop depending on the loaded set.** Field options come from the existing `GET /reference/job_field` (page-cached client-side); employment types come from one shared constant replacing the two inline copies. The experience buckets stay a client constant, byte-identical to the server's accepted values.

The experience filter is implemented as a SQL expression over the `Experience:` line of `requirements` — no schema change, correct against all existing rows. **ponytail:** regex-on-text is the ceiling; if a future filter needs the bucket indexed or the convention drifts, the upgrade path is a write-time `experience_level` column plus backfill migration.

## Consequences

- One list screen is 1–2 network requests with card-sized rows; time-to-content no longer grows with the total number of published jobs.
- List responses get smaller as data grows (card columns are fixed-width-ish), instead of larger.
- Saved jobs that expired since saving still vanish (published + unexpired visibility, unchanged from today).
- `GET /jobs` search now matches `description` and `company_name` in addition to `title` — a deliberate superset of the old client-side match.
- Consumers relying on undocumented list payload shape are unaffected: `fields=card` is opt-in and the default response is unchanged (Hyrum's law honored by construction).
- Admin review and employer edit dialogs pay one extra `GET /jobs/:id` per open in exchange for list payloads that stop shipping megabytes of unused text.
- **Employer list search narrows to title/office/location.** It previously also matched `description` client-side over the loaded set; card rows do not carry it and the employer route has no search param. Accepted: title/office/location covers the table's actual use, and adding a server search param is a follow-up if it bites.
- **Salary-band parity correction (browse mode).** Rows with undisclosed salary (`salary_min` null) are excluded from every band in the server-filtered browse list. The old client coerced null→0 and included them in "Below ₱15,000"; the plan's original "matches the client" claim was inaccurate for that band. Saved mode keeps its local filter semantics.
- **Employment type is an exact match (browse mode).** Legacy rows with NULL `employment_type` no longer surface under "Full-time" (the old display default). Only imported/legacy rows are affected; no UI writes a NULL type.
- **Employer card rows carry `remarks` only for the owner or a super-admin**, so PESO moderation feedback ("Rejected — reason") survives the employer's card list without leaking to anonymous callers of `GET /employers/:id/jobs` (the public employer profile requests `fields=card` too); the shared `JOB_CARD_COLS` constant stays remarks-free for every other consumer.
- Card rows keep the pre-existing flat `company_name`/`logo_path`/`logo_updated_at` trio alongside the `employers` embed — unchanged compatibility shape, not a new contract surface.
- Saved mode sanitizes stored ids to UUID shape and truncates to the first 500 before `POST /jobs/by-ids`; a corrupt localStorage entry can no longer 400 the whole screen.
