# Move the profile save button into the card header

Date: 2026-12-01
Status: approved by user, ready for `frontend` agent
Scope: one shared layout file — no page, API, DB, or component-library changes

## Confirmed brief

Move the save button from the row below the profile card to the top-right of
the card header, inline with the header title and above the tab list. The
three profile pages (job-seeker, employer, super-admin) all use
`TabbedProfileLayout`, so the single change covers all of them. The button
stays `type="submit"` inside the `<form>`; save behavior is unchanged.

The `saveHint` status line does not move — it keeps its current place below
the tabs, gated the same way as today.

## Implementation point — `src/shared/components/TabbedProfileLayout.jsx`

1. Pass the save button to the existing `Panel` `action` prop (renders in
   `CardAction`: top-right of the card header, aligned with the title,
   `row-span-2 row-start-1`). The `Panel` component already supports this —
   do not modify `design.jsx` or `card.jsx`.

   ```jsx
   <Panel
     title={activeSection.title}
     description={activeSection.description}
     size="sm"
     action={showSave && (
       <Button type="submit" disabled={saving}>
         <Save data-icon="inline-start" />
         {saving ? savingLabel : saveLabel}
       </Button>
     )}
   >
   ```

2. Delete the old bottom save block (the `{showSave && (<div …>…</div>)}` after
   `</Tabs>`), including the `<Button>` inside it.

3. Keep the hint as a simple footnote below the tabs, preserving current
   visibility (`showSave` gating) and the `role="status"`:

   ```jsx
   {showSave && saveHint && (
     <p role="status" className="text-xs text-muted-foreground">{saveHint}</p>
   )}
   ```

4. Keep the `Save` and `Button` imports; they are still used.

## Tests

No test changes expected — every existing query targets the button by role
and accessible name, not position. Confirm with the full suite. If
`Profile.a11y.test.jsx`'s `role="status"` hint assertion fails, fix the hint
placement, not the assertion.

## Done when

- `npm test` and `npm run lint` pass (output seen, not assumed).
- Manual check on any profile page: save button sits top-right of the card
  header, inline with the header title, above the tab list; still saves on
  click; hidden on the account/resumes tabs; hint still appears below the
  tabs when the form is dirty.

## Out of scope

- Moving the save hint into the header.
- Changing `Panel`, `Card`, or `CardAction`.
- Any behavior change to the dirty/save logic.
