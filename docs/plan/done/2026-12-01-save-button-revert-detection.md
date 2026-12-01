# Save button hides again when an edit is reverted

Date: 2026-12-01
Status: approved by user, ready for `frontend` agent
Follow-up to: `docs/plan/done/2026-12-01-save-button-only-when-changed.md`
Scope: frontend only — no API, DB, or shared-layout changes

## Confirmed brief

The profile save button must also disappear when the user reverts a change,
i.e. when the form returns to its last-loaded or last-saved values. Applies to
the same three pages. Replace the boolean `dirty` flag with a `pristine`
snapshot compared literally.

- Snapshot = the **form state exactly as loaded / exactly as submitted**
  (client-side raw values). Do NOT snapshot `formFromUser(user)` or the server
  row — they are title-cased/normalized and would produce false "changed"
  states.
- Seeding points: initial load, and after each successful save (snapshot =
  submitted values, including normalized phone values).
- Edits made while a save request is in flight remain "changed", because the
  snapshot is what was actually submitted.
- Comparison is literal via `JSON.stringify` on the form object (key order is
  stable: both form and snapshot derive from the same object literal and
  spreads preserve insertion order). Accepted ceiling: retyping a value with
  different capitalization than what was loaded still counts as an edit — the
  save is a harmless no-op. Mark with a short `ponytail:` comment.
- No shared hook/abstraction — three small local implementations.

## Implementation points

### 1. `src/features/job-seeker/Profile.jsx`

- Replace `const [dirty, setDirty] = useState(false)` (line ~171) with:
  - `const [pristine, setPristine] = useState(() => JSON.stringify(formFromUser(user)))`
  - `const dirty = JSON.stringify(form) !== pristine` (derive after `form`)
- Remove both `setDirty(true)` calls: in `setField` and in the contact-number
  `onChange` (the latter bypasses `setField`).
- In `handleSubmit`, after `const phone = normalizePhone(form.phone)`, add
  `const submitted = { ...form, phone }`.
- On the success path, replace `setDirty(false)` (line ~393) with
  `setPristine(JSON.stringify(submitted))`. Keep the existing
  `setForm((previous) => ({ ...previous, phone }))` — it normalizes the phone
  without wiping in-flight edits.
- Update the existing `ponytail:` comment to describe the snapshot compare.

### 2. `src/features/employer/CompanyProfile.jsx`

- Replace `const [dirty, setDirty] = useState(false)` with
  `const [pristine, setPristine] = useState(() => JSON.stringify(form))`
  (declare after `form`) and `const dirty = JSON.stringify(form) !== pristine`.
- In the `getEmployer()` load handler (line ~143), build the form object as a
  local `const next = { ... }`, then `setForm(next)` and
  `setPristine(JSON.stringify(next))` together.
- Remove `setDirty(true)` in the shared field-builder `onChange` (line ~356).
- In `handleSubmit`, after `const representative_phone = normalizePhone(...)`,
  add `const submitted = { ...form, phone, representative_phone }`.
- On the success path (both the update and provision branches converge before
  the form normalization at line ~266), replace `setDirty(false)` with
  `setPristine(JSON.stringify(submitted))`. Keep the existing
  `setForm((previous) => ({ ...previous, phone, representative_phone }))`.

### 3. `src/features/super-admin/Profile.jsx`

- Replace `const [dirty, setDirty] = useState(false)` with a snapshot of the
  four name states initialized from the same initial expressions
  (`titleCase(user?.first_name)` etc.), declared after the four field states:
  ```js
  const [pristine, setPristine] = useState(() => ({
    firstName: titleCase(user?.first_name),
    middleName: titleCase(user?.middle_name),
    lastName: titleCase(user?.last_name),
    suffix: titleCase(user?.suffix),
  }))
  const dirty = firstName !== pristine.firstName
    || middleName !== pristine.middleName
    || lastName !== pristine.lastName
    || suffix !== pristine.suffix
  ```
- Remove `setDirty(true)` in `changeName`.
- In `handleSubmit`, before `await updateProfile(...)`, add
  `const submitted = { firstName, middleName, lastName, suffix }`.
- On the success path, replace `setDirty(false)` with `setPristine(submitted)`
  next to `setSaved(true)` (after `refreshUser`).

## Tests

Add one revert test per page: edit a field → button appears → restore the
original value → button absent. Add to the files that already hold the
absent → present → hidden tests:

- `src/features/job-seeker/__tests__/Profile.address.test.jsx` — use an
  optional field that starts empty (e.g. Headline): type a value, assert the
  button, clear it back to the original value, assert absent.
- `src/features/employer/__tests__/CompanyProfile.address.test.jsx` — same
  pattern with an empty text field (e.g. Website).
- `src/features/super-admin/__tests__/Profile.name.test.jsx` — change First
  Name, assert the button, retype the original state value, assert absent.

Existing tests that make a real edit before saving should keep passing; do not
weaken assertions.

## Done when

- `npm test` and `npm run lint` pass (output seen, not assumed).
- Manual check: fresh load → no button; type → button; revert to original →
  button gone; new edit → button; successful save → button gone.

## Out of scope

- Case-insensitive / whitespace-normalized diffing.
- Per-tab dirty tracking.
- Backend, API, DB, or `TabbedProfileLayout` changes.
