# MFA panel — Enter-to-submit + QR hint

Status: approved by user (2026-11-28). Bounded change, one component.

## Confirmed brief

In the 2FA activation view of the MFA panel:
1. Pressing Enter in an input submits the section's action — no UI button click required.
2. The QR instruction mentions example authenticator apps.

## Files

- `src/shared/components/MfaPanel.jsx` — the only implementation file.
- `src/shared/components/__tests__/Mfa.test.jsx` — extend existing suite (no new test file).

## Change 1 — Enter submits (embedded-panel pattern)

Premise correction (verified): every `MfaPanel` usage sits inside `TabbedProfileLayout`'s
single page `<form>`, so native forms in the panel would be nested — invalid HTML and a
break of the profile pages' form-count assertions. The repo's established pattern for
embedded panels (`ChangePassword`) is reused instead:

- Keep each section a `<div>` and add `onKeyDown` that fires the section handler when
  `event.key === "Enter" && event.target.tagName === "INPUT"` (preventDefault first).
  The `INPUT` guard prevents double-firing from button focus.
- Sections: enable → `handleEnrollMfa`, activation view → `handleVerifyMfa`,
  disable view → `handleDisableMfa`.
- Buttons stay `type="button"` with their existing `onClick`.
- "Copy backup codes" and "Cancel" unchanged.
- Disabled state logic unchanged (`verifyingMfa`, `enrollingMfa`, `disablingMfa`).
- No new dependencies.

## Change 2 — QR hint text

Replace: `Scan the QR with your authenticator app.`

With: `Scan the QR with your authenticator app (e.g. Google Authenticator, Microsoft Authenticator, Authy, or 1Password).`

## Testing

- Extend `Mfa.test.jsx`: verification code path — `fireEvent.keyDown(input, { key: 'Enter' })`
  calls `verifyMfaEnrollment` with the entered code (jsdom supports this because the
  handler is explicit keydown, unlike implicit form submission).
- Acceptance: `npm test` and `npm run lint` pass. The two profile address tests and the
  unrelated `server/` pagination tests must be reported if they still fail, without
  touching those files.

## Out of scope

- Login-time 2FA challenge page (user asked for the activation page only).
- Any other MFA behavior, styling, or copy.
