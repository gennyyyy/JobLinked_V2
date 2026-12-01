# Save button only appears when the profile has unsaved changes

Date: 2026-12-01
Status: approved by user, ready for `frontend` agent
Scope: frontend only — no API, DB, or shared-layout changes

## Confirmed brief

- The profile save button renders only when the form has unsaved edits.
  Hidden on load, appears on any edit, hidden again after a successful save.
  A failed save keeps it visible.
- Applies to all three profile pages that share `TabbedProfileLayout`:
  - job-seeker `src/features/job-seeker/Profile.jsx` — "Save my profile"
  - employer `src/features/employer/CompanyProfile.jsx` — "Save company profile"
  - super-admin `src/features/super-admin/Profile.jsx` — "Save profile"
- Semantics: **any edit counts** (dirty flag). Typing then fully reverting
  still shows the button; clicking it is a harmless no-op save. Accepted
  ceiling, marked with a `ponytail:` comment per page.
- Button is hidden, not disabled.

## Implementation points

Do **not** change `src/shared/components/TabbedProfileLayout.jsx`; each page
already owns its `showSave` condition.

1. `src/features/job-seeker/Profile.jsx`
   - Add `const [dirty, setDirty] = useState(false)`.
   - Set `dirty` in `setField` — it already covers text fields, skills chips
     (`updateSkills` calls `setField`), and both phone handlers.
   - `showSave={dirty && activeTab !== 'account' && activeTab !== 'resumes'}`.
   - On successful save (after `await updateProfile(...)`, success path only)
     call `setDirty(false)`. Do not clear it in `catch`/`finally`.
2. `src/features/employer/CompanyProfile.jsx`
   - Add `dirty` state.
   - Set it in the shared field-builder `onChange` (the `setForm(...)` around
     line 345) — all text fields route through it. Do **not** set it in the
     initial load (`setForm` around line 141) or the post-save resync
     (around line 257).
   - `showSave={dirty && activeTab !== "account"}`.
   - Clear it after the successful save resync (same place as line ~257).
   - Verify no other edit path bypasses the builder; the file has only those
     four `setForm` call sites.
3. `src/features/super-admin/Profile.jsx`
   - Add `dirty` state.
   - Set it in `changeName` — it is the single edit helper for the four name
     fields.
   - `showSave={dirty && activeTab === 'account'}`.
   - Clear it after `await refreshUser(user)` on the success path
     (next to `setSaved(true)`).

## Tests

Existing tests click save with an untouched form, so the button will be
absent and they will fail. Minimal fix per failing test: make one edit
(`fireEvent.change` on any visible field) before the first save click.
Do not weaken assertions.

Known affected files (grep for `/save my profile|save company profile|save profile/i`
to catch the rest):

- `src/features/job-seeker/__tests__/Profile.address.test.jsx`
- `src/features/job-seeker/__tests__/Profile.required.test.jsx`
- `src/features/job-seeker/__tests__/Profile.skills.test.jsx`
- `src/features/job-seeker/__tests__/Profile.preferences.test.jsx`
- `src/features/job-seeker/__tests__/Profile.employment.test.jsx`
- `src/features/job-seeker/__tests__/Profile.barangay.test.jsx`
- `src/features/job-seeker/__tests__/Profile.a11y.test.jsx`
- `src/features/job-seeker/__tests__/ProfileResumeUpload.test.jsx`
- `src/features/job-seeker/__tests__/ProfileResumeDelete.test.jsx`
- `src/features/employer/__tests__/CompanyProfile.address.test.jsx`
- `src/features/employer/__tests__/CompanyProfile.required.test.jsx`
- `src/features/super-admin/__tests__/Profile.name.test.jsx`

Add one small test per page asserting: button absent on load → appears after
an edit → absent after a successful save. Fold into an existing describe
block of the matching test file rather than creating new files where one
exists.

## Docs

`docs/guides/job-seeker-walkthrough.md` step 8 says "Click **Save my profile**".
Check whether the preceding steps already have the user enter data (the button
would already be visible). Only if the walkthrough reaches step 8 with an
untouched form, add one line telling the reader to make an edit first.

## Done when

- `npm test` passes and `npm run lint` passes (output seen, not assumed).
- Manual check: fresh job-seeker profile load shows no save button; typing
  in any field shows it; a successful save hides it.

## Out of scope

- Value-level diffing / revert detection.
- Backend, API, DB, or `TabbedProfileLayout` changes.
- Account/Security tab behavior beyond existing conditions.
