# Registration Resume Autofill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring back the old client-side "Autofill from resume" picker on the jobseeker registration (Step 1 only). Parse-only: the file never leaves the browser.

**Architecture:** Restore the purged-but-tuned subsystem from git history byte-identical (extractor, mapper, mapper tests, picker UI), re-add the hook with one small adaptation to the current form shape, and wire the review gate into the register shell. No upload at registration (mandatory email verification means signup has no session — ADR-070), no server, DB, or profile-page changes.

**Tech Stack:** React (JS, no TS), Vitest + Testing Library, pdfjs-dist + mammoth (dynamic imports), existing `api` client seam.

**Spec:** `docs/arch/adr-070-registration-resume-autofill.md`

## Global Constraints

- Profile page: **no autofill** (user-confirmed 2026-12-04). Profile upload code stays untouched.
- The Create a Resume builder stays dead: no `CreateResumeModal`, no client use of `/api/resumes/generate`, `server/src/routes/resumes.js` untouched.
- No new dependencies beyond re-adding `"mammoth": "^1.13.0"` and `"pdfjs-dist": "^6.4.299"` (exact old versions, dynamic-imported in `resumeText.js`).
- No server, DB, or schema changes. JS/JSX only; follow existing patterns; Tailwind tokens from `src/index.css`.
- **Parse-only:** the picked file is never uploaded at registration and `uploadResume` is not imported by the auth feature. No IndexedDB deferral, no auth-config changes (ADR-070).
- Autofill fills **empty fields only**; typed input is never overwritten.
- Restored-from-git files (`resumeText.js`, `resumeAutofill.js`, `resumeAutofill.test.js`, `ResumePicker.jsx`) must be byte-identical to their history versions — restore with `git show <ref>:<path> > <path>`, never hand-retyped. All adaptations live in the hook, form wiring, and Register shell.
- History refs for restores: `git show ce3fa21~1:src/shared/utils/resumeAutofill.js`, `ce3fa21~1:src/shared/utils/__tests__/resumeAutofill.test.js`, `f56c0c2~1:src/shared/lib/resumeText.js`, `f56c0c2~1:src/shared/components/ResumePicker.jsx`, `f56c0c2~1:src/features/auth/useResumeAutofill.js`.

## Review Focus

- **Two-column / letter-spaced PDF** → mapper must leave fields blank (the blank contract), never garble. Pinned: Task 1's restored mapper tests include the letter-spaced fixture — they must pass unmodified.
- **File never uploaded at registration** — parse-only; no `uploadResume` import anywhere under `src/features/auth/`, no `documents` mock in the register tests. Structural: Task 4's tests never touch the network for resumes.
- **Bad file input** (wrong extension, >2 MB PDF, >5 MB DOCX) → status message, zero form changes. Pinned: Task 2 hook tests.
- **Old houseNumberUnit values don't fit today's Lot/Block** (digit-only) → the hook drops the `houseNumberUnit` fill entirely (blk/lot tokens stay in `streetAddress` per the mapper). Pinned: Task 2 hook test "drops the houseNumberUnit fill".

---

### Task 1: Restore the parser, extractor, and mapper tests (+ deps)

**Files:**
- Modify: `package.json` (dependencies)
- Create: `src/shared/lib/resumeText.js`
- Create: `src/shared/utils/resumeAutofill.js`
- Create: `src/shared/utils/__tests__/resumeAutofill.test.js`

**Interfaces:**
- Produces: `extractResumeText(file: File): Promise<string>` from `@/shared/lib/resumeText`; `mapResumeText(text: string)` from `@/shared/utils/resumeAutofill` returning `{ firstName, middleName, lastName, email, mobileNumber, birthdate, houseNumberUnit, streetAddress, subdivisionBuilding, barangayDistrict, cityMunicipality, provinceState, postalCode, skills: string[], education: { level, school, field, year } }`. Task 2's hook consumes both.

- [ ] **Step 1: Add the two dependencies** to `package.json` `dependencies`: `"mammoth": "^1.13.0"`, `"pdfjs-dist": "^6.4.299"`, then run `npm install`.
- [ ] **Step 2: Restore the three files from history** (byte-identical, per the Global Constraints refs):
  ```bash
  git show f56c0c2~1:src/shared/lib/resumeText.js > src/shared/lib/resumeText.js
  git show ce3fa21~1:src/shared/utils/resumeAutofill.js > src/shared/utils/resumeAutofill.js
  git show ce3fa21~1:src/shared/utils/__tests__/resumeAutofill.test.js > src/shared/utils/__tests__/resumeAutofill.test.js
  ```
- [ ] **Step 3: Run the restored mapper tests**

  Run: `npx vitest run src/shared/utils/__tests__/resumeAutofill.test.js`
  Expected: PASS (all cases; these are the historical tests, unmodified).

- [ ] **Step 4: Commit** `feat: restore resume text extraction and field mapper`

### Task 2: Form constants + hook restore with adaptations

**Files:**
- Modify: `src/features/auth/jobSeekerRegistration.js` (constants, EMPTY_FORM, validate)
- Create: `src/features/auth/useResumeAutofill.js` (restore + adapt)
- Test: `src/features/auth/__tests__/useResumeAutofill.test.js`

**Interfaces:**
- Consumes: `mapResumeText` (Task 1), `extractResumeText` (Task 1), `MAX_PDF_SIZE`/`MAX_RESUME_SIZE` from `./jobSeekerRegistration`.
- Produces: `useResumeAutofill({ form, setForm, education, setEducation })` → `{ autofillStatus: string, touched: string[], handleResumeChange: (event) => void }`. `EMPTY_FORM` gains `resumeAttached`, `resumeReviewConfirmed`; `validate()` gates on them (Task 4 consumes both).

- [ ] **Step 1: Re-add the size constants and form flags** in `src/features/auth/jobSeekerRegistration.js`:
  - Export the constants (verbatim from history):
    ```js
    export const MAX_PDF_SIZE = 2 * 1024 * 1024;
    export const MAX_RESUME_SIZE = 5 * 1024 * 1024;
    ```
  - Add to `EMPTY_FORM` (after `confirmAccurate: false,`): `resumeAttached: false,` and `resumeReviewConfirmed: false,`
  - Add to `validate()` (before `return e;`):
    ```js
    if (values.resumeAttached && !values.resumeReviewConfirmed) e.resumeReviewConfirmed = "Please confirm you will review the resume autofill information";
    ```
- [ ] **Step 2: Write the failing hook tests** in `src/features/auth/__tests__/useResumeAutofill.test.js`. Mock `@/shared/lib/resumeText` (`extractResumeText: vi.fn()`). Use `renderHook` from `@testing-library/react`. Resume text fixtures: copy a fixture string from the restored `resumeAutofill.test.js` (its `SAMPLE` and neighbors) — never invent a new format. Cases:
  1. Fills empty fields and lists touched labels in `autofillStatus` (`Autofill done — please check: …`); sets `form.resumeAttached` true.
  2. Never overwrites a typed value (pre-set `firstName` stays, other fields fill).
  3. Skills: appended to `form.skills`, deduped case-insensitively, capped at 20.
  4. Education merge: fills only empty keys of the current `{ level, school, field, year, studying }` state; `studying: true` is preserved; empty `year` stays empty.
  5. Drops the `houseNumberUnit` fill: it never reaches `form.lot`, is never in `touched`.
  6. Non-PDF/DOCX extension → status `Couldn't read this format — upload a PDF or DOCX to autofill.`, form unchanged.
  7. Oversize (PDF > `MAX_PDF_SIZE`, DOCX > `MAX_RESUME_SIZE`) → the corresponding size status message, form unchanged.
- [ ] **Step 3: Run** `npx vitest run src/features/auth/__tests__/useResumeAutofill.test.js` — Expected: FAIL (hook file doesn't exist yet).
- [ ] **Step 4: Restore and adapt the hook** — `git checkout f56c0c2~1 -- src/features/auth/useResumeAutofill.js` (no PowerShell `>` redirection — it mangles UTF-8), then apply exactly these edits:
  - In `FIELD_LABELS`, delete the `houseNumberUnit: "House/Unit",` line.
  - In the merge loop (`for (const [key, value] of Object.entries(mapped))`), extend the skip line to `if (key === "skills" || key === "education" || key === "houseNumberUnit") continue;` and add a comment:
    ```js
    // ponytail: houseNumberUnit fill dropped — Lot/Block are digit-only today; old values ("blk. 17 lot 21") don't fit. Street peel keeps blk/lot in streetAddress.
    ```
  - Everything else stays verbatim; the return stays `{ autofillStatus, touched, handleResumeChange };` (no file ref — parse-only).
- [ ] **Step 5: Run the hook tests** — Expected: PASS. Then run `npx vitest run src/shared/utils/__tests__/resumeAutofill.test.js` — still PASS.
- [ ] **Step 6: Commit** `feat: restore registration resume autofill hook`

### Task 3: Restore the picker UI on the personal step

**Files:**
- Create: `src/shared/components/ResumePicker.jsx`
- Modify: `src/features/auth/JobSeekerPersonalStep.jsx`

**Interfaces:**
- Consumes: `ResumePicker` props `{ id, label, accept, help, status, error, disabled, onChange, className, labelClassName, children, statusProps, reviewAcknowledgement }` (restored verbatim).
- Produces: `JobSeekerPersonalStep({ form, errors, set, autofillStatus, autofillTouched = [], handleResumeChange, inputClass, labelClass, reqMark })` — Task 4 passes the three new props.

- [ ] **Step 1: Restore the component** — `git show f56c0c2~1:src/shared/components/ResumePicker.jsx > src/shared/components/ResumePicker.jsx` (byte-identical).
- [ ] **Step 2: Add the three props and render the picker** in `JobSeekerPersonalStep.jsx` — new signature `({ form, errors, set, autofillStatus, autofillTouched = [], handleResumeChange, inputClass, labelClass, reqMark })`, new imports `import ResumePicker from "@/shared/components/ResumePicker";`, and render this block as the first child of `<div className="space-y-4">` (verbatim from `git show f56c0c2~1:src/features/auth/JobSeekerPersonalStep.jsx`):
  ```jsx
  <ResumePicker
    id="resumeAutofill"
    label="Autofill from resume (PDF or DOCX only)"
    labelClassName={labelClass}
    accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    onChange={handleResumeChange}
    help="PDF up to 2 MB or DOCX up to 5 MB. We'll fill in details below; review and edit them before continuing."
    status={autofillStatus}
    statusProps={{ "data-autofill-touched": autofillTouched.join(",") }}
    reviewAcknowledgement={{
      id: "resumeReviewConfirmed",
      required: !!form.resumeAttached,
      checked: form.resumeReviewConfirmed,
      onChange: (checked) => set("resumeReviewConfirmed", checked),
      error: errors.resumeReviewConfirmed,
      label: "I understand resume autofill can make mistakes and will review and correct the extracted information before continuing.",
    }}
  />
  ```
- [ ] **Step 3: Verify the suite still passes** — Run: `npx vitest run src/features/auth/__tests__/JobSeekerRegister.test.jsx` — Expected: PASS (existing tests unaffected; PersonalStep's new props are optional with defaults).
- [ ] **Step 4: Commit** `feat: restore resume picker on registration personal step`

### Task 4: Register shell wiring (parse-only)

**Files:**
- Modify: `src/features/auth/JobSeekerRegister.jsx`
- Test: `src/features/auth/__tests__/JobSeekerRegister.test.jsx`

**Interfaces:**
- Consumes: hook return from Task 2 (`useResumeAutofill`), review gate from Task 2's `validate`.
- Produces: Step 1 advances only after the review acknowledgement when a resume was attached. No upload, no success-screen change.

- [ ] **Step 1: Wire the hook and step gate** in `JobSeekerRegister.jsx`:
  - Import: `import { useResumeAutofill } from "./useResumeAutofill";` (named export).
  - After the `captcha` line: `const { autofillStatus, touched, handleResumeChange } = useResumeAutofill({ form, setForm, setEducation });`
  - `STEP_FIELDS[0]` gains `"resumeReviewConfirmed"` (append to the first array).
  - Pass to the personal step: `autofillStatus={autofillStatus}`, `autofillTouched={touched}`, `handleResumeChange={handleResumeChange}`.
- [ ] **Step 2: Write the register test** in `src/features/auth/__tests__/JobSeekerRegister.test.jsx` — new `describe('JobSeekerRegister resume autofill', ...)` with `vi.mock('../../../shared/lib/resumeText', () => ({ extractResumeText: vi.fn() }))` only (no `documents` mock — nothing uploads). Pick a file via `fireEvent.change(screen.getByLabelText(/Autofill from resume/i), { target: { files: [new File(['x'], 'r.pdf', { type: 'application/pdf' })] } })`; make `extractResumeText` resolve a fixture string copied from the restored mapper tests. Case: after the status confirms autofill, clicking Next shows the review error "Please confirm you will review the resume autofill information"; checking `resumeReviewConfirmed` and clicking Next advances to Step 2.
- [ ] **Step 3: Run** `npx vitest run src/features/auth/__tests__/JobSeekerRegister.test.jsx` — Expected: FAIL first, PASS after Step 1.
- [ ] **Step 4: Full check** — Run `npm test` (all suites) and `npm run lint`. Expected: both pass. Also `grep -rn "uploadResume" src/features/auth` — expected: no matches (parse-only).
- [ ] **Step 5: Commit** `feat: gate registration step 1 on resume review acknowledgement`

---

## Out of scope (do not build)

- Profile-page autofill, the Create a Resume builder, `/api/resumes/generate` client usage, the `eval:autofill` harness, any server/DB change, `ResumeFileField` restoration (ADR-066 inlines its one call site).
- Initial resume upload at registration (rejected 2026-12-04 — mandatory email verification means sign-up has no session; see ADR-070). No IndexedDB deferral.

## Amendment 2026-12-04 (post-review fixes)

The independent review approved the feature with should-fix findings; the implementation was amended in the same change set:

1. **Education named in the status.** The hook now receives `education` and computes the education merge decision synchronously, so "Autofill done — please check: …" includes Education (and an education-only resume no longer reports "Couldn't find any details"). The `setEducation` updater still re-checks `prev`.
2. **Graduation year not auto-filled.** The education merge skips `year` (mapper takes the first year of a range, and "Present" gets treated as a plain year — both would submit a wrong `end_year`). The user enters the year explicitly; `validateEducation` already requires it.
3. **Acknowledgement resets per parse.** A successful parse sets `resumeReviewConfirmed: false`, so the review box always post-dates the autofill it covers.
4. **Superseded picks ignored.** A parse sequence ref drops the result of any pick that was replaced by a later one before extraction finished.
5. **New tests:** education appears in the status; education-only resume status; year stays blank on range/"Present" text; rejected extraction shows the failure status and keeps the form; a value edited during the async parse is not overwritten; skills-at-cap does not falsely claim Skills; register: the checkbox clears the error before Next, no resume means Next advances ungated, unchecking re-blocks.
