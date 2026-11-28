# TagField x-button hover effect

Confirmed brief (2026-11-28, user approved in chat).

## What
The x that removes a tag chip gets a hover effect: the icon turns danger red on hover. Requested from the job-seeker Profile "Skills & experience" tab; fixed in the shared component so all chips behave the same.

## How
- File: `src/shared/components/TagField.jsx`, remove-tag `<button>` (currently line 43).
- Add `transition-colors hover:text-destructive` to the existing className. Keep the existing hover background tint. No new components, no new props.

## Done when
- `npm run lint` passes.
- Hovering any tag chip's x in the Skills & experience tab turns the icon red with a smooth color transition; existing background tint still applies.

## Out of scope
- No change to chip styling, layout, TagField API, or any other component.
- No test: pure CSS hover, nothing to assert.
