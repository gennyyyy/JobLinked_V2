# Findings Verification — Confidence Ledger (2026-12-04)

Read-only re-check of BH-01…BH-54 and NP-01…NP-10. Verdicts: **Real** (objective defect, fixed or open), **Conditional** (<95% in this deployment), **Not a bug** (design/quality/docs), **False** (claim does not hold).

Evidence codes: **R** = red test existed at fix commit; **C** = code path re-read at HEAD; **H** = pre-fix code/history inspected; **N** = Node/runtime proof; **D** = docs/spec contradiction.

## BH findings

| ID | Verdict | Confidence | Evidence |
|---|---|---|---|
| BH-01 | Real (fixed) | 99% | H: SQL bound title/message one past params; R: `notify-matching` red assertion `max($n) === params.length`; C: indices now +1/+2. |
| BH-02 | Real (fixed) | 99% | H: seeker projection was `a.*` incl. `employer_notes`, seeker UI rendered it; R: privacy test red; C: explicit safe columns. |
| BH-03 | Real (fixed) | 98% | H: role move wrote no `auth."user"."role"`; auth gate requires provider role; R: promotion test red; C: write in tx. |
| BH-04 | Real (fixed) | 98% | H: dedicated delete ignored `admin_invites`; generic delete had no check; FK nulls tag; R: 409 tests red; C: shared count. |
| BH-05 | Real (fixed) | 99% | H: four client exports quoted but never prefixed formulas; N: encoder red case; C: shared `toCSV`. |
| BH-06 | Real (fixed) | 98% | H: public job queries never joined employer status; apply accepted suspended employers; R: employer-status tests red; C: gate on list/detail/by-ids/AI/apply. |
| BH-07 | **Not a bug** (design) | 90% | C: `dashboard.view` exposing applicant PII was a deliberate permission scope until D2 changed it; no violated contract existed. Fixed per decision. |
| BH-08 | Real (fixed) | 99% | H: API `desc` + component clocked the last (oldest) row; C: now `asc`; R: history test red. |
| BH-09 | Real (fixed) | 98% | H: `GET /jobs/:id` had no deadline check; list did; C: `canViewJob` now composes expiry; R: 404 tests. |
| BH-10 | Real (fixed) | 98% | H: `Date.parse` only on deadline; no publish floor; C: `deadlineFloorError` on create/transition; R: 400 tests. |
| BH-11 | Real (fixed) | 99% | H: employer `JOB_COLS`/`writeStatus` accepted `remarks`; C: admin-only; R: remarks tests red. |
| BH-12 | Real (fixed) | 95% | H: fallback provision omitted website/description and could hit CONSENT_REQUIRED; reachable only for a session without pending row; C: fallback now routes to complete-registration. |
| BH-13 | Real (fixed) | 98% | H: move inserted only 5 base columns; C: per-target maps + accreditation; R: profile-move tests red. |
| BH-14 | Real (fixed) | 96% | H: expiry UI read a field the API never stored; PESO-Services claim false; D6 chose copy correction; C: field/claims removed. |
| BH-15 | Real (fixed) | 99% | H: dashboard read `target/actor/date`; API returns `target_name/actor_name/created_at`; C: corrected; R: render test red. |
| BH-16 | Real (fixed) | 99% | H: hook exposed `unavailable`/`fail` but forms never read them; script failure locked every form; C: `onFail` wired; R: fail-open tests. |
| BH-17 | Real (fixed) | 99% | H: `listEmployees()` sent no paging; route defaults 25; stats derived from that page; C: stats endpoint + server paging; R: red. |
| BH-18 | Real (fixed) | 99% | H: pages fetched 500/50 then client-paginated; unreachable tail; C: server envelopes; R: pager tests. |
| BH-19 | Real (fixed) | 98% | H: report aggregates over first 500 rows + last-6-months chart; C: SQL summary over range; R: summary tests. |
| BH-20 | **Conditional** | 80% | H: offset-less `datetime-local` stored under DB session TZ while display is Manila. Wrong only when the API/database TZ is not UTC+8; repo assumes a fixed UTC+8 deployment. Fixed to explicit +08:00, but not proven broken live. |
| BH-21 | Real (fixed) | 99% | H: `null` meant “no change”; leaving Interview could not clear; C: key-presence semantics; R: clearing test red. |
| BH-22 | Real (fixed) | 99% | H: admin salary no `Number.isFinite`; `22P02` → 500; C: guard; R: 400 test. |
| BH-23 | Real (fixed) | 99% | H: seeker child dates unchecked; DB CHECK/date errors → 500; C: format/order guards; R: 400 tests. |
| BH-24 | Real (fixed) | 98% | H: `accreditation_status` editable on any role table; `42703` → 500; C: employer-only 400; R: test. |
| BH-25 | Real (fixed) | 85% | H: provision accepted invalid birthdate and could 500. But the new `validDate` still accepts rollover dates (NP-01), so the class is only partially fixed. |
| BH-26 | Real (fixed) | 97% | H: Settings wrote `employment_type`/`education_level` rows no code reads (forms use constants); C: editors removed; R: test. |
| BH-27 | Real (fixed) | 97% | H: one device-global localStorage key for all accounts; C: per-user key + migration; R: isolation/migration tests. |
| BH-28 | Real (fixed) | 96% | H: server-ranked page re-sorted client-side, so page boundaries/order were wrong; C: server order rendered; R: order test. |
| BH-29 | Real (fixed) | 98% | H: badge always-on for public pages and never-on for cards (embed lacked status); C: status embedded + conditional; R: badge tests. |
| BH-30 | Real (fixed) | 98% | H: erasure scrub omitted `nationality`; C: reset to default; R: erase test. |
| BH-31 | Real (fixed) | 97% | H: export omitted structured education/experience/employment; C: added arrays; R: export test. |
| BH-32 | Real (fixed) | 95% | H: any save required education and a failure unmounted the form; C: optional + inline banner; R: red tests. |
| BH-33 | Real (fixed) | 95% | H: PATCH response lacks `has_logo`, so the saved logo disappeared until reload; C: re-fetch; R: logo test. |
| BH-34 | Real (fixed) | 96% | H: TagField committed only on Enter/button; Save-click dropped the draft; C: blur commits; R: skills test. |
| BH-35 | Real (fixed) | 98% | H: admin PATCH published without accreditation/date checks, flag resolution, or employer notice; `/publish` lacked checks; C: shared preflight; R: red tests. |
| BH-36 | Real (fixed, partial) | 92% | H: several route-level 500s (415, prototype role, reference types) confirmed by red tests; C: fixed. The broader SQLSTATE class is still open via 22008 (NP-01). |
| BH-37 | Real (fixed) | 97% | H: public list/detail/by-ids selected `j.*` incl. `remarks`; C: stripped for non-owner/admin; R: remarks tests. |
| BH-38 | Real (fixed) | 95% | H: `/auth/me` email sync had no 23505 handling; C: swallowed+logged; R: conflict test red. |
| BH-39 | **Not a bug** | 85% | Three rankers produced inconsistent ordering — a quality/consistency issue, not a violated contract. Fixed alongside BH-28; no user-facing failure proven. |
| BH-40 | Real (fixed) | 99% | H: employer pager changed `page` but every fetch used page 1/500; C: wired; R: paging test. |
| BH-41 | Real (fixed) | 97% | H: employer search only card title/office/location over first 500; description-only match impossible; C: server search; R: test. |
| BH-42 | Real (fixed) | 90% | H: pending/approved/rejected rendered “Draft” in the detail dialog; C: label map; R: test. Cosmetic but wrong. |
| BH-43 | **Not a bug** | 90% | `item.documents?.length` was always undefined because the API never sends documents; dead UI, no incorrect action. Removed. Quality only. |
| BH-44 | **Not a bug** | 92% | Raw lowercase labels rendered for non-pending statuses; copy inconsistency, not a functional defect. Fixed. |
| BH-45 | **Not a bug** | 95% | `'Hired'` never matches the enum; dead condition only. No behavior difference. Removed. |
| BH-46 | **Not a bug** | 88% | Dead code (unused panel/imports) and an unreachable email-change feature. Quality/product gap, not a defect; D5 mounted the panel. |
| BH-47 | Real (performance risk) | 95% | H: User Management walked every 500-row user page on mount; broadcast had an unbounded sequential mail loop. Both are scale risks confirmed in code, not wrong results. C: stats endpoint + 100-row batches. |
| BH-48 | Real (fixed) | 96% | H: public “Job seekers” counted inactive/erased rows while employers counted active; C: active filter; R: test. |
| BH-49 | Real (fixed) | 95% | H: erasure deleted verification rows by email, but BA keys them by `value = userId`, so nothing matched (no exploit; rows lingered). C: value delete; R: test. |
| BH-50 | Real (fixed) | 96% | H: module-level `getLegal` promise cache never invalidated; C: cleared on save; R: cache test. |
| BH-51 | **Conditional** | 85% | H: `takeApplyIntent()` in render; StrictMode/re-render consumed it. Production single-render path usually works, so the failure is dev/latent, not proven in prod. C: handler-only now. |
| BH-52 | Real (fixed) | 93% | H: portal logo linked `/`, and `PublicRoute` destroys sessions there — clicking the logo signed users out. Design consequence of ADR-021, but a real UX defect. C: logo → role home. |
| BH-53 | Real (fixed) | 94% | H: success toast fired before the request resolved and the error path replaced the form; C: post-resolve + inline banner; R: test. |
| BH-54 | Real (fixed) | 97% | H: education `<select value="">` displayed “Elementary” as the first option while state stayed empty, contradicting validation; C: placeholder; R: test. |

## NP findings (second pass)

| ID | Verdict | Confidence | Evidence |
|---|---|---|---|
| NP-01 | Real (open) | 96% | N: `Date.parse('2026-02-31')` is finite; those strings reach PG date/timestamptz; PG documents out-of-range dates as 22008, absent from the backstop. Not live-PG-proven. |
| NP-02 | Real (open) | 97% | C: employer delete never steps back from page >1; NotificationsPage has the missing pattern. |
| NP-03 | Real (open) | 95% | C: mark-read (single/bulk) removes rows without the delete path's page fallback. |
| NP-04 | Real (open) | 95% | C: range change does not clear `summary`/set loading; old aggregates render under new dates. |
| NP-05 | Real (open) | 95% | C: `getEmployer()` refresh shares the PATCH try; a refresh failure reports “save failed”. |
| NP-06 | **Not a bug** | 95% | Stale shared copy; no incorrect behavior. |
| NP-07 | Real (UX gap) | 90% | Stats failure renders zeros silently; misleading but low-impact. |
| NP-08 | **Not a bug** | 99% | Stale contract entry for a removed `POST /api/audit`; no caller. |
| NP-09 | **Not a bug** | 99% | Dead exports only (`matchJob`, `markAllRead`); no production caller. |
| NP-10 | **Not a bug** | 99% | Documentation consequence of NP-01. |

## Result

**Not all 64 findings hold as real bugs at >95% confidence.**

- **46/64 (72%)** are real defects/risks at ≥95%: 41 BH findings plus NP-01…NP-05.
- **8/64 (12%)** are real but below 95% or conditional: BH-20 (timezone only if the DB session TZ is not UTC+8), BH-25 (partially fixed by NP-01), BH-36 (partially fixed), BH-42 (cosmetic label), BH-51 (StrictMode/latent), BH-52 (design consequence), BH-53 (UX), NP-07 (silent zeros).
- **10/64 (16%)** are **not bugs**: BH-07 (permission-scope product decision), BH-39 (consistency/duplication), BH-43/44/45 (dead UI/copy), BH-46 (dead code/feature gap), NP-06 (copy), NP-08/NP-09 (docs/dead code), NP-10 (docs).

The only open finding that is both real and operationally significant is **NP-01**: impossible calendar dates still reach Postgres and produce 22008 → 500 across birthdate/deadline/interviewAt/seeker dates/audit filters. Everything else open is low-severity UI or cleanup. All 54 original fixes are present; this ledger only reclassifies whether each claim was a defect, not whether it was resolved.





