# Settings reference cards clip when expanded

Status: approved, awaiting implementation
Date: 2026-11-29

## Confirmed brief

- **What:** the collapsed "Edit values" cards under Super Admin → Settings → Reference data clip their content once expanded. Education levels hides the "Add education level" button; Employment types hides the tail of its list.
- **How:** the card grows with its content and the page scrolls. No inner scroll container, no fixed-height cap (user's choice).
- **Done when:** with both sections expanded, every value row, the "New …" input, and its Add button are fully visible; `npm test` and `npm run lint` pass.
- **Out of scope:** API, database, reference values, page layout, the collapse behaviour itself.

## Root cause

`src/features/super-admin/Settings.jsx` `ReferenceCategory`:

- `Panel ... className="max-h-[34rem]" contentClassName="flex min-h-0 flex-1 flex-col overflow-hidden"`
- `<details>` and the list wrapper also carry `flex` / `min-h-0` / `overflow-y-auto`.

A column flex container with `height: auto` and only `max-height` does not shrink its children, so the list renders at full content height, the card is clamped to 34rem, and the Card's `overflow-hidden` cuts the form/list. The inner scroll never engages because no definite height exists in the flex chain.

## Change (only this file)

`src/features/super-admin/Settings.jsx`, `ReferenceCategory` markup:

1. `Panel`: keep `id`, `title`, `description`, `size="sm"`. Remove `className="max-h-[34rem]"` and `contentClassName` (which also removes the scroll-region role it injected).
2. `<details>`: plain element, remove `className`.
3. List wrapper: `className="mt-2"`, remove `min-h-0 flex-1 overflow-y-auto pr-1`.
4. Leave the list, form, handlers, confirmation modal, and everything else untouched.

No test changes: jsdom cannot observe CSS clipping, and the existing settings tests do not depend on the removed classes.

## Acceptance check

- Dev server already running at http://localhost:5173 (do not start another).
- Super Admin → Settings → Reference data: expand both cards. All rows plus input and Add button render, nothing is cut off, no scrollbar appears inside the card.
- `npm test` → pass.
- `npm run lint` → pass.
