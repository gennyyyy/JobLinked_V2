# Education tab: bin icon remove button

Confirmed brief (2026-11-28, user approved in chat).

## What
In the job-seeker Profile education tab, replace the text "Remove" button on each education record with a bin (trash) icon button that turns red on hover.

## How
- File: `src/features/job-seeker/Profile.jsx`, education `<li>` row (currently line 630).
- Replace `<Button type="button" variant="ghost" onClick={...}>Remove</Button>` with:
  - `variant="ghost"`, `size="icon-sm"`, `aria-label="Remove education"`
  - `className="text-muted-foreground transition-colors hover:text-destructive"`
  - child: `<Trash2 className="size-4" />` (Trash2 already imported on line 3; no import change)
- Keep `handleRemoveEducation(edu.id)` onClick exactly as is.

## Done when
- `npm run lint` passes.
- Each education row shows a gray bin icon that fades red on hover, with the ghost hover background retained.

## Out of scope
- No change to removal logic, API, other buttons, or the avatar remove button.
- No test: pure styling, nothing to assert.
