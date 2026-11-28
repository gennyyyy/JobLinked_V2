# Job card company name overflows instead of truncating

## Confirmed brief

- **What:** Long employer/company names in job cards run past the card edge and are clipped
  ("Metro Printing Press Mahabang Parang", "Santa Maria General Services Tumaña"). They must
  truncate on one line with an ellipsis, and the full name must be reachable on hover.
- **Where:** every job card — shared `JobCard` (public jobs, seeker jobs, saved jobs,
  employer profile) and the "Picked for your skills" cards on the seeker dashboard.
- **Out of scope:** layout redesign, wrapping to multiple lines, schema/API changes, merging
  the two card implementations.
- **Done when:** no job card overflows for a long company name; `title` exposes the full
  name; `npm test` and `npm run lint` pass.

## Root cause

`CardHeader` is `display: grid` with an implicit `auto` column. The company line is
`truncate` (nowrap) inside a `min-w-0 flex-1` cell, so the header's auto track sizes to the
name's max-content width — wider than the card. The card's `overflow-hidden` then clips the
text, and `truncate` never gets a width to ellipsize against. `min-w-0` on the inner cell
cannot cap the track's max-content size.

## Fix (approved)

1. `src/components/ui/card.jsx` — constrain the base header column with
   `grid-cols-[minmax(0,1fr)]`. One shared line fixes every card; cards that render
   `CardAction` keep `grid-cols-[1fr_auto]` because the `has-data-*` variant is more specific.
2. `src/shared/components/JobCard.jsx` — add `title={companyName(job)}` to the company line.
3. `src/features/job-seeker/Dashboard.jsx` — same `title` on the unlabeled duplicated header.
4. `src/shared/components/__tests__/JobCard.test.jsx` — regression check: a long company name
   is rendered in the header, carries the `truncate` class, and its `title` equals the full name.

## Audit

Grep `CardHeader` + `truncate`/nowrap content for any other card with the same latent
overflow; report findings, fix only those that actually clip.

## Acceptance

- `npm test` green, `npm run lint` clean.
- Visual check (dev server or built page) with an employer name longer than the card:
  single line, ellipsis, no text outside the card border.
