# ADR-070: Registration resume autofill + initial upload

**Status:** Accepted — 2026-12-04. Amends ADR-066.

## Context

ADR-062 purged the resume subsystem; ADR-066 restored profile upload and employer viewing but explicitly excluded autofill ("no autofill", user-confirmed 2026-12-01) and profile-only upload. The pre-purge registration had a working client-side autofill (tuned regex mapper over 2026-11-11 accuracy work, ~90% on labeled Filipino resumes) that was discarded with it. The user wants it back, registration only. The Create a Resume builder (2026-11-27) stays dead.

## Decision

- **Restore** the client-side registration autofill from git history, byte-identical where possible: `src/shared/lib/resumeText.js` (pdfjs/mammoth, local arrayBuffer — no network), `src/shared/utils/resumeAutofill.js` (regex mapper + skills gazetteer), their unit tests, the `ResumePicker` UI, and the `useResumeAutofill` hook.
- **Scope: registration only.** The profile page keeps direct-on-pick upload with **no autofill** (explicit user constraint, 2026-12-04). No employer, super-admin, or server surfaces change.
- **Parse-only at registration (amended 2026-12-04):** the picked file is read locally and **never uploaded**. Email verification is mandatory (`server/src/ba.js` `requireEmailVerification: true`), so sign-up returns no session and an authenticated upload is impossible at that moment. ADR-066's profile-only upload is unchanged: the user uploads after first sign-in. A deferred in-browser upload (IndexedDB until first sign-in) and relaxing verification were both considered and rejected — fragile and security-sensitive respectively.
- **Fill rule:** only empty fields are filled; typed input is never overwritten. A required review acknowledgement gates Step 1→2 and is reset on every successful parse, so it always covers the latest autofill. A superseded pick (second file chosen while the first parse is in flight) is ignored.
- **Graduation year is never auto-filled:** the restored mapper takes the first year of a range ("2018 - 2022" → 2018) and treats "Present" as a plain year; since the value is submitted as `end_year`, the hook deliberately leaves `education.year` for the user to enter. The mapper stays byte-identical.
- **Deliberate drop:** the old `houseNumberUnit` fill is not restored — today's Lot/Block fields are digit-only and old values ("blk. 17 lot 21", "Unit 402") don't fit. The mapper keeps blk/lot tokens inside `streetAddress` only when written inline; wrapped values are dropped.

## Alternatives considered

- Revive the resume builder modal — rejected; user explicitly excluded it.
- Autofill on the profile page too — rejected by user.
- Server-side extraction endpoint (`/api/ai/resume-extract`, ADR-045) — rejected; the client heuristic is already tuned, offline, and tested.
- Initial upload at signup — rejected 2026-12-04: sign-up has no session under mandatory email verification, so the branch would be dead production code; deferring the File in IndexedDB only works same-browser, and relaxing verification is a security decision no feature deserves.

## Consequences

- `mammoth ^1.13.0` and `pdfjs-dist ^6.4.299` return to dependencies (dynamic-imported, so a DOCX pick never loads pdfjs and vice versa).
- No server, DB, or schema changes. `server/src/routes/resumes.js` (ADR-066) is reused as-is; `/api/resumes/generate` stays unreferenced.
- Registration requires the autofill review acknowledgement before leaving Step 1 whenever a resume was attached.
