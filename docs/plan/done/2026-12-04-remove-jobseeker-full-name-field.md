# Remove Jobseeker "Full Name" Profile Field — Implementation Plan

**Goal:** Remove the redundant legacy "Full Name" input from the jobseeker profile; First/Middle/Last/Suffix become the only name path.

**Architecture:** Frontend-only change in `src/features/job-seeker/Profile.jsx`. The API already derives `full_name` from name parts (`server/src/routes/profiles.js`, ADR-046) and `full_name` remains a non-editable derived value. No API, schema, or server change.

**Tech Stack:** React (JSX), Vitest + Testing Library.

## Confirmed Brief

- **What:** Delete the jobseeker profile's standalone "Full Name" field. First Name (required), Middle Name, Last Name (required), Suffix (optional) stay.
- **Other user levels:** Employer (`CompanyProfile.jsx`) and super-admin (`Profile.jsx`) profiles have no Full Name field — they already use split name fields only. No changes there. Employer's "Company Name" is the business name and stays.
- **How:** Remove the field, its form state (`form.name`), its validation branch, and the legacy `patch.full_name` save path. Always validate/save the split name parts. The 30-day name lock (ADR-058) still disables/omits all name parts.
- **Consequence accepted:** a legacy profile storing only `full_name` must enter First/Last name on its next profile save. First/Last were already required.
- **Out of scope:** server routes, database, registration/invite flows, `full_name` display in Account overview/top nav, employer/super-admin profiles.
- **Done when:** `npm test` passes and `npm run lint` is clean.

## Global Constraints

- JavaScript/JSX only; no TypeScript.
- Do not modify `db/schema.sql`, `server/`, or shared utilities.
- Keep the existing ADR-058 lock behavior (`nameLockHelp`) and required markers.
- Do not reorder or restyle unrelated fields.

---

## Task 1: Remove the field and legacy name path from the component

**Files:**
- Modify: `src/features/job-seeker/Profile.jsx`

**Interfaces:**
- Produces: profile save payload carries only `first_name`, `middle_name`, `last_name`, `suffix` for names (or omits them while `nameLockHelp` is set). No `full_name` is ever sent.

- [ ] **Step 1: Remove the field**

Delete the `TextField label="Full Name"` line in the Personal tab (currently line 615). Leave the Contact Number `TextField` in its existing grid wrapper.

- [ ] **Step 2: Remove legacy state and mapping**

- In the `NAME_FIELDS` map, delete the `['name', true]` entry.
- Delete `name: ''` from `EMPTY_FORM`.
- In `formFromUser`, delete the `name: titleCase(user.full_name || buildFullName(...))` property.
- Remove `buildFullName` from the `@/shared/utils/names` import (it is no longer used in this file).

- [ ] **Step 3: Validate name parts only**

In `validate()`, replace the `hasNameParts` conditional with unconditional split-name checks inside `if (!nameLockHelp)`:

- First Name required, then `nameError(form.firstName)`.
- Last Name required, then `nameError(form.lastName)`.
- `nameError(form.middleName, true)`, `nameError(form.suffix, true)`.

In the tab-routing condition, remove `next.name ||`.

- [ ] **Step 4: Save name parts only**

In `handleSubmit`, remove `hasComponents` and the `else patch.full_name = ...` branch. Inside `if (!nameLockHelp)`, always set:

- `patch.first_name = form.firstName.trim().toLowerCase()`
- `patch.middle_name = form.middleName.trim().toLowerCase()`
- `patch.last_name = form.lastName.trim().toLowerCase()`
- `patch.suffix = form.suffix.trim().toLowerCase()`

Update the ADR-058 comment so it no longer claims `full_name` is sent.

- [ ] **Step 5: Run the focused profile tests**

Run: `npx vitest run src/features/job-seeker/__tests__`
Expected: failures only in the tests updated by Tasks 2–4.

---

## Task 2: Update `Profile.address.test.jsx`

**Files:**
- Modify: `src/features/job-seeker/__tests__/Profile.address.test.jsx`

- [ ] Add `first_name: 'juana', last_name: 'santos'` to the `STORED` fixture so successful-save tests have valid names.
- [ ] "loads the stored profile into the form": replace the Full Name assertion with First Name = `Juana` and Last Name = `Santos`.
- [ ] "saves the edited details": edit First Name and Last Name instead of Full Name; expect `first_name: 'juanita'`, `last_name: 'santos'` (lowercase) in the payload, and assert the payload has no `full_name` property.
- [ ] "blocks the save and explains what is missing" (empty user): expect `Enter your first name.` instead of `Enter your full name.`
- [ ] "title-cases stored lowercase values": delete the Full Name assertion; keep the First Name assertion.

- [ ] **Run:** `npx vitest run src/features/job-seeker/__tests__/Profile.address.test.jsx`
Expected: PASS.

---

## Task 3: Update `Profile.required.test.jsx`

**Files:**
- Modify: `src/features/job-seeker/__tests__/Profile.required.test.jsx`

- [ ] Add `first_name: 'juana', last_name: 'santos'` to the `STORED` fixture. Keep `full_name` (still used by other UI).
- [ ] Delete the four legacy full-name tests:
  - `still saves a legacy profile that only has a full name`
  - `strips a digit typed into the legacy full name`
  - `blocks a legacy full name that contains numbers and says letters only`
  - `still saves a legacy full name that contains a suffix period`
- [ ] In `requires the last name when the split name fields are used`, remove the `Enter your full name.` assertion and rename the test to `requires the last name`.
- [ ] In the 30-day-lock payload assertion, drop `full_name` from the omitted-key list.
- [ ] In the required-marker loop, remove `/^Full Name/`.

- [ ] **Run:** `npx vitest run src/features/job-seeker/__tests__/Profile.required.test.jsx`
Expected: PASS.

---

## Task 4: Update accessibility and fixture-only tests

**Files:**
- Modify: `src/features/job-seeker/__tests__/Profile.a11y.test.jsx`
- Modify: `src/features/job-seeker/__tests__/Profile.skills.test.jsx`
- Modify: `src/features/job-seeker/__tests__/Profile.preferences.test.jsx`

- [ ] `Profile.a11y.test.jsx`: replace `/full name/i` with `/first name/i` in the label list; change the pre-submit message assertion to `Enter your first name.`
- [ ] `Profile.skills.test.jsx` and `Profile.preferences.test.jsx`: add `first_name: 'juana', last_name: 'santos'` to each `STORED` fixture so their successful saves still validate.

- [ ] **Run:** `npx vitest run src/features/job-seeker/__tests__`
Expected: PASS.

---

## Task 5: Full verification

- [ ] **Run:** `npm test`
Expected: all tests pass.
- [ ] **Run:** `npm run lint`
Expected: clean, no new warnings/errors.

---

## Review Focus

- A legacy user with only `full_name` must see blank First/Last and be blocked until they fill them — accepted.
- The 30-day name lock must still omit every name field from the save payload.
- Contact Number must remain visible and functional after the field deletion.
- No `full_name` key may appear in the jobseeker profile save payload.
