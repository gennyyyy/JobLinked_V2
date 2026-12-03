# Delete-Account Modal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move account erasure into a dedicated confirmation modal that discloses exactly which data is deleted (role-aware, per ADR-060), gated by an exact-match `DELETE` keyword and a 30-second cooldown on the confirm button that starts once the keyword is typed.

**Architecture:** Frontend-only. `DangerZonePanel` replaces its inline confirm form with the existing `ConfirmationModal` shell (`danger` variant), passing the role-aware disclosure list as `children`. `ConfirmationModal` gains a single `confirmDisabled` prop so its confirm button can be disabled during the cooldown. The cooldown is a `setInterval` countdown owned by `DangerZonePanel`. Server contract `{"confirm":"ERASE"}`, the `eraseAccount()` service, auth flow, schema, and ERD are all untouched.

**Tech Stack:** React (JS) + Tailwind tokens, Vitest + Testing Library (fake timers).

**Spec:** Approved in-chat design, 2026-12-02 (this session). Confirmed brief:

- **What:** Panel button opens a modal with: lead line "Upon deleting your account, all of your personal data will be deleted permanently:", role-aware deleted-data list, retained-records note, data-export hint, `Type DELETE to confirm` input, and a confirm button showing a 30→0s countdown that enables at 0.
- **How:** Reuse `ConfirmationModal` (one new prop), rewrite `DangerZonePanel` render, extend its test file. Copy comes verbatim from this plan (ADR-060-derived — no invented data classes).
- **Done when:** Modal shows the correct list for seeker/employer; confirm stays disabled until `DELETE` is typed exactly AND 30s elapsed; editing the keyword restarts the cooldown; cancel/Escape resets state; erase failure keeps the modal open with the error inside it; existing `ConfirmationModal` callers unaffected; `npm test` and `npm run lint` pass.
- **Out of scope:** emails, admin visibility of erasures, undo/grace window (dropped plan), server changes, new dependencies.

## Global Constraints

- Plain JS/JSX — TypeScript is not used in this repo (AGENTS.md).
- No backend change: `DELETE /api/account` keeps body `{"confirm":"ERASE"}`; `src/shared/services/account.js` is untouched; no new endpoints, no schema/ERD change, no new dependencies.
- Keyword is exact-match `DELETE` (case-sensitive), exactly as today's panel.
- Reuse `ConfirmationModal` + `useDialog` — do NOT create a new modal component; each modified file keeps its own existing formatting style (DangerZonePanel: no semicolons; ConfirmationModal: semicolons).
- Countdown is client-side `setInterval`; reset to 30 whenever the keyword does not equal `DELETE`.
- Tests live next to source, run with `npm test`; lint with `npm run lint`.

## Review Focus

Existing failure modes no single task's happy path exercises — each pinned by the test named here:

1. **Stale enabled confirm:** the user types `DELETE`, edits away, retypes — the cooldown must restart; a previously-enabled button must never stay enabled across a keyword change. → Restart test in Task 1.
2. **Erase failure UX:** on server error the modal must stay open with the error rendered inside the dialog — no silent close, no redirect home. → Failure test in Task 1.
3. **Reopen cleanliness:** cancel or Escape mid-cooldown, then reopening must show an empty input and a fresh 30s cooldown — not a resumed timer. → Reset test in Task 1.
4. **Role-aware disclosure:** employer must see postings/company-document items, seeker the resume/education items; super-admin never gets the panel (existing staff test pins that). → Variant tests in Task 1.
5. **Back-compat:** `confirmDisabled` defaults to false so every existing caller (RoleManagement, Settings, JobPosts ×2, NotificationsPage) keeps an always-enabled confirm. → Default-on assertion in `ConfirmationModal.test.jsx` + whole suite green in Task 2.

---

### Task 1: Deletion modal in DangerZonePanel

**Files:**
- Modify: `src/shared/components/ConfirmationModal.jsx:5,29-34` (props + confirm button)
- Modify: `src/shared/components/DangerZonePanel.jsx` (full render rewrite)
- Test: `src/shared/components/__tests__/ConfirmationModal.test.jsx` (extend)
- Test: `src/shared/components/__tests__/AccountSettings.danger.test.jsx` (rewrite erase tests, add variants)

**Interfaces:**
- Consumes: existing `ConfirmationModal` (title, message, onConfirm, onCancel, confirmLabel, cancelLabel, danger, children, portal + useDialog), existing `eraseAccount()` service, existing `useAuth()`.
- Produces: `ConfirmationModal` gains `confirmDisabled?: boolean` (default `false`, wired as `disabled` on its confirm Button). `DangerZonePanel` behavior only — no new exports, no service changes. Task 2 relies on nothing new.

- [ ] **Step 1: Write the failing tests**

In `ConfirmationModal.test.jsx`, add:

```js
it('disables the confirm button when confirmDisabled is true, enabled by default', () => {
  render(<ConfirmationModal message="x" confirmDisabled onConfirm={vi.fn()} onCancel={vi.fn()} />)
  // the confirm (non-ghost, last) button is disabled
  // re-render without the prop → enabled (Review Focus 5 pin)
})
```

In `AccountSettings.danger.test.jsx`, rewrite the two erase tests and add variants. Shared notes:

- With a modal open, the opener button STAYS mounted behind the overlay — every button/label query inside the modal must be scoped: `const dialog = screen.getByRole('dialog'); within(dialog).getByRole('button', ...)`. Unscoped `getByRole('button', { name: /delete account permanently/i })` now throws (two matches) — that ambiguity is expected, not a bug.
- Use `vi.useFakeTimers()` for cooldown steps and `vi.useRealTimers()` before the final click's `await waitFor(...)`.

Rewrite `'requires DELETE before erasing, then redirects home'` → `'requires DELETE plus a 30s cooldown before erasing, then redirects home'`:

```js
// open modal via the panel opener button → getByRole('dialog') present
// seeker disclosure visible: getByText(/resume files and profile photo/i)
// confirm (inside dialog) disabled: no keyword typed
// type 'delete' (lowercase) → still disabled (exact match)
// type 'DELETE' → label shows countdown: /delete account permanently \(30s\)/i, still disabled
// vi.advanceTimersByTime(29_000) → label shows (1s), still disabled
// vi.advanceTimersByTime(1_000) → enabled, label without countdown
// vi.useRealTimers(); click → eraseAccount called once; window.location.assign('/')
```

Rewrite `'shows the server message when erasure fails'`:

```js
// eraseAccount.mockRejectedValueOnce(new Error('Cannot erase this account'))
// full fake-timer flow to enabled, click
// await findByRole('alert') → textContent 'Cannot erase this account'
// dialog still present (within(dialog) found the alert); location.assign NOT called
```

Add `'restarts the cooldown when the keyword is edited'`:

```js
// type 'DELETE' → advance 10_000 → label shows (20s)
// change value to 'DEL' → disabled, label back to plain
// change value to 'DELETE' → label shows (30s), still disabled  (Review Focus 1)
```

Add `'cancel resets keyword and cooldown; reopening starts fresh'`:

```js
// type 'DELETE', advance 5_000, click dialog Cancel button → dialog gone
// click opener again → input value '', label plain, confirm disabled (Review Focus 3)
```

Add `'employer sees the employer disclosure list'`:

```js
// useAuth employer → open modal → getByText(/all job postings/i) present;
// queryByText(/resume files and profile photo/i) null; erase flow assertions not repeated (Review Focus 4)
```

Existing staff/panel-level tests (`'does not offer erasure to staff accounts'`, AccountSettings renders) stay as-is.

- [ ] **Step 2: Run — expect FAIL** (no `confirmDisabled` prop; modal not implemented).

Run: `npm test -- src/shared/components/__tests__/AccountSettings.danger.test.jsx src/shared/components/__tests__/ConfirmationModal.test.jsx`

- [ ] **Step 3: Implement `ConfirmationModal.confirmDisabled`**

Add `confirmDisabled = false` to the props destructure; pass `disabled={confirmDisabled}` to the confirm Button (line 29). Nothing else changes.

- [ ] **Step 4: Implement the `DangerZonePanel` rewrite**

State + timer (keep the file's no-semicolon style):

```jsx
const COOLDOWN_SECONDS = 30
const [deleteOpen, setDeleteOpen] = useState(false)
const [confirmText, setConfirmText] = useState('')
const [secondsLeft, setSecondsLeft] = useState(COOLDOWN_SECONDS)
const [erasing, setErasing] = useState(false)
const [eraseError, setEraseError] = useState('')
const keywordReady = confirmText === 'DELETE'

useEffect(() => {
  if (!keywordReady) { setSecondsLeft(COOLDOWN_SECONDS); return }
  const t = setInterval(() => setSecondsLeft((s) => (s > 0 ? s - 1 : 0)), 1000)
  return () => clearInterval(t)
}, [keywordReady])
```

`handleErase` — no form submit anymore: `async function handleErase() { if (confirmText !== 'DELETE' || secondsLeft > 0 || erasing) return; …same body… }`. `cancelErase` additionally does `setSecondsLeft(COOLDOWN_SECONDS)`.

Copy constants (verbatim — do not invent data classes; both roles end with `'Your login — the account cannot be recovered'`):

```js
const SEEKER_DELETED_ITEMS = [
  'Your profile details — name, contact number, address, birthdate',
  'Headline, education and experience summaries, skills',
  'Education and work experience records',
  'Resume files and profile photo',
  'Notifications and preferences',
]
const EMPLOYER_DELETED_ITEMS = [
  'Company and representative names, contact details, address',
  'Company email, website, description, industry, logo',
  'Accreditation documents — files deleted',
  'All job postings — archived, posting text cleared',
]
```

Render: keep the Panel + opener `Button` (`onClick={() => setDeleteOpen(true)}`), drop the inline form entirely, then:

```jsx
{deleteOpen && (
  <ConfirmationModal
    title="Delete account permanently"
    message="Upon deleting your account, all of your personal data will be deleted permanently:"
    danger
    confirmDisabled={confirmText !== 'DELETE' || secondsLeft > 0 || erasing}
    confirmLabel={
      erasing ? 'Deleting…'
      : secondsLeft < COOLDOWN_SECONDS ? `Delete account permanently (${secondsLeft}s)`
      : 'Delete account permanently'
    }
    onConfirm={handleErase}
    onCancel={cancelErase}
  >
    <ul className="mb-4 list-disc space-y-1 pl-5 text-sm">
      {(user?.role === 'employer' ? EMPLOYER_DELETED_ITEMS : SEEKER_DELETED_ITEMS).map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
    <p className="mb-4 text-xs text-muted-foreground">
      Placement and application records PESO must keep by law (RA 8759/10691) stay without your
      identifying details; free text on them is removed.
    </p>
    <p className="mb-4 text-xs text-muted-foreground">
      You can download your data first from Account settings. This cannot be undone.
    </p>
    <div>
      <label htmlFor={confirmId} className="block text-xs text-muted-foreground">Type DELETE to confirm</label>
      <Input id={confirmId} value={confirmText} onChange={(e) => setConfirmText(e.target.value)}
        autoComplete="off" autoCapitalize="characters" spellCheck={false} className="mt-1 max-w-56" />
    </div>
    {eraseError && <p role="alert" className="mt-3 text-xs text-destructive">{eraseError}</p>}
  </ConfirmationModal>
)}
```

Imports: add `useEffect`, import `ConfirmationModal from './ConfirmationModal'`. Keep `useId`, `useAuth`, `eraseAccount`, `Input`, `Button`, `Panel`, `ShieldCheck`.

- [ ] **Step 5: Run both test files — expect PASS** (same command as Step 2). Commit:

```bash
git add src/shared/components/ConfirmationModal.jsx src/shared/components/DangerZonePanel.jsx src/shared/components/__tests__/AccountSettings.danger.test.jsx src/shared/components/__tests__/ConfirmationModal.test.jsx
git commit -m "Move account deletion into a disclosure modal with keyword + 30s cooldown"
```

### Task 2: Whole-suite verification

- [ ] Run `npm test` — expect: full suite PASS (new tests green; RoleManagement, Settings, JobPosts, NotificationsPage, `dialogA11y.test.jsx` unaffected and green — Review Focus 5).
- [ ] Run `npm run lint` — expect: no new errors.
- [ ] Manual probe (dev server): as a job-seeker, open Account settings → Danger zone → "Delete account permanently" → modal shows the seeker list, confirm disabled; type `DELETE` → countdown 30→0, button enables only at 0; Cancel → reopening is clean. Repeat as employer for the employer list. Confirm a real erasure on a throwaway account redirects to `/`.
- [ ] Commit any fixups; move this plan file to `docs/plan/done/` only after the whole suite is green.

## Deliberately skipped (ponytail ledger)

- `aria-live` countdown announcement — the disabled button + label text is the signal; add when screen-reader feedback on the countdown becomes a requirement.
- `<form>` wrapper (Enter-to-submit) — the modal confirm button is the single confirm affordance; intentional change from the inline form.
- Server-side cooldown/rate limiting — client-only friction; the server keeps its own `confirm === 'ERASE'` guard.
- Grace period / undo window — dropped design, not reopened here.
