# Inline 2FA Verify Error Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the 2FA activation panel, "Invalid code. Please try again." renders directly below the Verification Code input instead of at the top of the panel.

**Architecture:** `TextField` already has an `error` slot (`src/shared/components/design.jsx:154-167`) that renders a `FieldError` (`role="alert"`, `aria-invalid`, `aria-describedby`) directly under its input. Give the verify failure its own `verifyError` state in `MfaPanel` and pass it to that slot. The shared `mfaError` paragraph stays at the top for the other actions (load, enroll, copy, disable).

**Tech Stack:** React (JSX), Vitest + Testing Library (jsdom).

**Spec:** Confirmed in session 2026-11-28 — inline error under the input (user chose this over moving the shared error block).

## Global Constraints

- Change only `src/shared/components/MfaPanel.jsx` and its test `src/shared/components/__tests__/Mfa.test.jsx`.
- Do not alter the message text ("Invalid code. Please try again." comes from `src/shared/services/auth.js`).
- Other MFA action errors must keep appearing at the top of the panel, unchanged.
- JavaScript/JSX only, no TypeScript.

## Review Focus

- Verify success must leave no stale inline error behind (the input unmounts).
- Starting a fresh enrollment must not resurrect an old verify error.
- The existing `role="alert"` assertion must keep passing — `FieldError` supplies that role, so no test rewrite is needed, only an added placement assertion.

---

### Task 1: Render the verify error inline under the Verification Code input

**Files:**
- Modify: `src/shared/components/MfaPanel.jsx`
- Test: `src/shared/components/__tests__/Mfa.test.jsx:129-137` (the existing `invalid code shows an error` test)

**Interfaces:**
- Consumes: `TextField`'s existing `error` prop; the existing `handleVerifyMfa` / `handleEnrollMfa` functions.
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Strengthen the existing failing test**

Replace the `invalid code shows an error` test body with:

```js
it('invalid code shows an error below the verification input', async () => {
  verifyMfaEnrollment.mockRejectedValue(new Error('Invalid code'))
  render(<MemoryRouter><MfaPanel /></MemoryRouter>)
  await waitFor(() => expect(listMfaFactors).toHaveBeenCalled())
  await startEnroll()
  const input = await screen.findByLabelText(/verification code/i)
  fireEvent.change(input, { target: { value: '000000' } })
  fireEvent.click(screen.getByRole('button', { name: /verify/i }))

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(/invalid code/i)
  // The message belongs to the code field: same field wrapper as the input.
  expect(input.closest('[data-slot="field"]')).toContainElement(alert)
  expect(input).toHaveAttribute('aria-invalid', 'true')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/shared/components/__tests__/Mfa.test.jsx`
Expected: the updated test FAILS — the current alert is a top-level `<p>` outside the field wrapper and the input has no `aria-invalid`.

- [ ] **Step 3: Implement the `verifyError` state in `MfaPanel.jsx`**

- Add `const [verifyError, setVerifyError] = useState('')` next to `mfaError`.
- In `handleVerifyMfa`: call `setVerifyError('')` where it currently calls `setMfaError('')`; in the `catch`, replace `setMfaError(err?.message || 'Invalid code.')` with `setVerifyError(err?.message || 'Invalid code.')`.
- In `handleEnrollMfa` (start of a fresh enrollment), also call `setVerifyError('')`.
- Pass the state to the Verification Code field:

```jsx
<TextField
  label="Verification Code"
  inputMode="numeric"
  autoComplete="one-time-code"
  maxLength={6}
  placeholder="Enter code"
  error={verifyError}
  value={verifyCode}
  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
/>
```

Leave the top-level `{mfaError && <p role="alert" ...>{mfaError}</p>}` exactly as it is.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/shared/components/__tests__/Mfa.test.jsx`
Expected: all tests in the file PASS (8 tests), including the updated placement assertions.

- [ ] **Step 5: Full check**

Run: `npm test && npm run lint`
Expected: lint green; test suite green except the 2 known pre-existing failures in `server/src/__tests__/admin.pagination.test.js` (stale `order by j.created_at desc limit` regexes vs the `, j.id desc` tiebreaker in `server/src/routes/jobs.js`, present since commit `220932f`, unrelated to this change). No NEW failures.

- [ ] **Step 6: Commit**

```bash
git add src/shared/components/MfaPanel.jsx src/shared/components/__tests__/Mfa.test.jsx
git commit -m "Show 2FA verify error inline under the code input"
```

**Done-when:** the updated `Mfa.test.jsx` passes with the placement assertions, lint is green, and no new test failures appear.
