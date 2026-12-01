# Super Admin Profile — read-only email field

Status: approved by user (2026-12-01). Bounded change.

## Confirmed brief

The Email Address field on Super Admin → Profile → Personal is `readOnly` today, so it keeps the
normal editable input look. It must match the existing read-only field in Account settings
(`src/shared/components/ChangePassword.jsx`, "Login Email (read only)"): not clickable, faded.

## Contract

- Email stays non-editable and is never part of the profile PATCH payload.
- Presentation only: `disabled` plus the same class names as the existing read-only field:
  `disabled:opacity-75 disabled:bg-input/30 disabled:cursor-default`.
- Label gains the same `(read only)` hint, matching the existing field.

## Files

- `src/features/super-admin/Profile.jsx` — swap `readOnly` for `disabled` + class; add label hint.
- `src/features/super-admin/__tests__/Profile.email.test.jsx` — assert `disabled` (keep value assertion).

## Acceptance

`npm test -- Profile.email` passes; field renders faded and is not focusable/clickable.

## Out of scope

No global input restyle, no other pages, no server or schema change.
