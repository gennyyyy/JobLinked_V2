# ADR-067 — Email notifications reuse user_preferences and the notifyUser chokepoint

## Context

Users should receive emails for three events: application status changes (seeker),
new applications (employer), and admin system announcements. A full transport already
exists (`server/src/mailer.js`: nodemailer, SMTP env config, branded layout, fail-closed
delivery logging), and in-app notifications already flow through one chokepoint —
`notifyUser()` in `server/src/util.js:70` — behind per-kind preferences in
`user_preferences` (`application_updates`, `community_announcements`), which the
Account Settings page already renders and gates via `GET/PATCH /api/account/preferences`.

Users want to hand-pick which notification kinds arrive by email.

## Decision

1. **No new table, no DDL.** The existing two `user_preferences` toggles gate both
   channels: `application_updates` covers status-change and new-application emails;
   `community_announcements` covers broadcast emails. One toggle per kind controls
   in-app + email together; defaults (true) preserve current behavior. A separate
   `email_preferences` table was rejected — duplicate UI/API surface for zero
   behavioral gain.
2. **Opt-in per call site, default off.** `notifyUser()` gains an optional `email`
   payload (`{ kind, jobTitle?, status? }`). Only the three selected trigger sites
   pass it: `applications.js:78` (new applicant → employer), `applications.js:169`
   (status change → seeker), and the broadcast route (`admin.js` system-notifications).
   Other `notifyUser` sites (job submitted for review, accreditation, document,
   petition results) send no email. Type-based auto-mapping was rejected: it cannot
   distinguish "job application" from "accreditation result" without new coupling.
3. **Fire-and-forget, no queue, no new dependency.** Email sends run inside
   `notifyUser`'s existing best-effort try/catch (call sites already `void` it) and a
   per-send catch in the broadcast loop. A failed SMTP send is logged by the existing
   `deliver()` failure logging and never fails the action that triggered it.
   The broadcast sends sequentially in the background after the in-app fan-out
   insert; the route response (`{ sent }`) is unchanged.
   `# ponytail:` sequential loop, chunk/parallelize if opted-in member count grows.
4. **Recipient data comes from the role tables.** Email + display name resolve via the
   same coalesce-across-`super_admins`/`employers`/`job_seekers` pattern already used
   by the audit-log actor lookup (`admin.js:254-259`); no join to the better-auth
   `user` table is introduced. A user id with no role row (or no email) is skipped
   silently. ADR-060 privacy holds: employer emails never contain applicant names.

## Consequences

- Preferences UX copy must say the toggles cover email too (small frontend change).
- Email content is composed from the notification's own text (title/message/job
  title) plus `appOrigin() + link` for the CTA — one more consumer of the
  first-CORS-origin-is-the-mail-origin rule (`appOrigin.js`).
- Same-status duplicate PATCH emails twice, exactly as the in-app notification
  already does; accepted as pre-existing behavior, not new debt.
