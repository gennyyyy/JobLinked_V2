# Remove Visible Page Headings on Logged-In Pages

## Brief

Remove the visible heading text (eyebrow, title, description) that `<PageHeading>` renders at the top of every authenticated page (job-seeker, employer, super-admin, shared Settings/Notifications/Profile layouts). Action buttons rendered via the `action` prop stay visible. Headings become screen-reader-only so document semantics and existing accessibility tests are preserved.

## Confirmed decisions

- Scope: authenticated pages only. Public site (`PageHero`) untouched. Breadcrumbs, panel titles, section headings untouched.
- Action buttons stay (Post a Job, Export CSV, Create announcement, View reports, status badges, role buttons).
- Heading text stays in the DOM as `<h1 className="sr-only">` for screen readers; nothing visible remains.
- Single-point change in `PageHeading`; call sites are NOT edited.

## Files

- Modify: `src/shared/components/design.jsx` (only the `PageHeading` function, ~line 80)

## Implementation

Replace the current `PageHeading` body with:

```jsx
export function PageHeading({ title, action }) {
  if (!action) return title ? <h1 className="sr-only">{title}</h1> : null
  return (
    <div className="flex justify-end gap-4">
      {title && <h1 className="sr-only">{title}</h1>}
      <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
    </div>
  )
}
```

Notes:

- `description`, `eyebrow`, and `compact` are no longer rendered. Call sites may still pass them; unknown props are ignored. Do not edit call sites.
- The sr-only `h1` is absolutely positioned, so it adds no layout gap; pages without actions render no wrapper box (no stray `space-y-8` gap at the top of the page).
- With only an action present, the wrapper right-aligns it (`justify-end`), matching the old top-right placement.

## Acceptance check

1. `npx vitest run src/features/job-seeker/__tests__/Jobs.a11y.test.jsx src/features/job-seeker/__tests__/Jobs.loading.test.jsx src/features/job-seeker/__tests__/Dashboard.error.test.jsx src/features/super-admin/__tests__/UserManagement.tabs.test.jsx src/features/super-admin/__tests__/RoleManagement.test.jsx` — all pass (they target headings by name/level; sr-only keeps them findable).
2. `npm test` — full suite green.
3. `npm run lint` — clean.
4. Manual sanity (optional): profile page no longer shows "Your story, your next step." or its description; employer dashboard still shows the "Post a Job" button top-right.
