# JobLinked — PESO Admin Walkthrough

A click-by-click demo for new PESO admin users. After login, the account lands in the **PESO Admin** workspace at `/super-admin`.

> PESO accounts are not self-registered. Another admin creates the account from **User management → Add user**, and the person accepts the email invite. For a demo, sign in with the prepared admin account.

> The address bar stays on the app root while you move around inside a portal. Use the sidebar and page buttons for navigation during the demo — not the URL.

---

## 1. Sign in and tour the Overview

1. Sign in with the admin email and password (enter the 6-digit code if two-factor is enabled).
2. Expected: the **PESO Admin** workspace opens on **Overview**.
3. Point out the summary cards: **Registered job seekers · Local employers · Pending accreditations · Active vacancies**, then the application and placement counts.
4. Point out **Local employment activity** (last 14 days), the **Accreditation review queue**, and **Recent workspace activity**.
5. Click **Open queue** in the **Accreditation review queue** panel.

### Forgot your password?

1. On the login page, click **Forgot password?**
2. Enter the admin email, complete the security challenge, and submit.
3. Expected: a reset email arrives. Open the link, set and confirm a new password, then sign in with it.

## 2. Review an employer accreditation

1. In the sidebar, click **Employer accreditation**.
2. Expected: pending submissions are listed first. Use the search and status filter if needed.
3. Click **Review** on an employer row.
4. In the dialog, review:
   - Company name, industry, address, contact details, and submission date.
   - **Accreditation documents** — click **View** to open a file, **Verify** to accept it, or **Reject** to flag it.
   - **Document petitions** — approve or reject a missing-document request.
   - **Vacancies** — aggregate counts only.
5. In **Review feedback / reason**, type a clear note. A reason is required for **Request documents** and **Reject**; approval feedback is optional.
6. Click one:
   - **Approve** — the employer can publish vacancies.
   - **Request documents** — the employer sees **Resubmission Requested** and can upload again.
   - **Reject** — the employer sees **Rejected** and the reason.
7. Expected: the row's status updates and the decision is written to the audit log.

## 3. Moderate job vacancies

1. In the sidebar, click **Job vacancy oversight**.
2. Expected: all employer vacancies with status and employer accreditation.
3. Search or filter by status (Draft, Pending Review, Published, Closed, etc.).
4. Click **Review** on a vacancy row.
5. Review the posting and any **Previous moderation feedback**.
6. Type a **Moderation note / reason**. It is required when flagging or removing.
7. Click one:
   - **Approve / restore** — publishes the post. Requires an approved employer and an unexpired deadline.
   - **Flag posting** — records a rejected status with the reason.
   - **Remove posting** — archives it. The record stays in audit and recruitment history.
8. Expected: the status updates immediately.

## 4. Manage users and roles

1. In the sidebar, click **User management**.
2. Expected: tabs **Users** and **Roles**.
3. On **Users**, use the search, **Assigned role**, and **Account status** filters.
4. Click **Add user** to invite a new admin or staff member:
   - Enter name, email, phone, and role.
   - For an employer role, add the company name.
   - Send the invite.
5. Expected: the user appears with status **Active** once they accept.
6. Explain the invite blocker: the new user opens the email link, sets a password on the reset screen, then signs in with that email. There is no public admin sign-up page.
7. Row menu → **View details** to inspect the account, or **Manage access** to:
   - Change the system role.
   - Assign a custom role.
   - Suspend or reactivate the account.
   - Reset the password or force a sign-out.
   - Enter a reason, then confirm.
8. Expected: **Role and access change history** records the previous role, new role, admin, timestamp, and reason.
9. On the **Roles** tab, create or edit a custom role and choose its permission bundle. Admins only see sidebar items their role permits.

## 5. Monitor applications and placements

1. In the sidebar, click **Applications & placements**.
2. Expected: summary cards **Applications in view**, **placements**, and **Interview stage**.
3. Filter by **Recruitment status** or **Candidate barangay**, or search for a candidate or job.
4. Click **View** on a row to inspect the application history.
5. Explain the definition: **Placed** means the employer marked the application as placed; it is not independently verified employment.

## 6. Review employment records

1. In the sidebar, click **Employment oversight**.
2. Expected: current and past employment records, created automatically when an employer confirms a hire.
3. Search by employee, position, or employer; filter by status and type; click **View record** to see details.

## 7. Generate reports

1. In the sidebar, click **Reports & insights**.
2. Set **Report period: from** and **Report period: to**.
3. Expected: the page validates the range (ordered, no more than ten years) and then renders:
   - Published vacancy records, applications, and placements.
   - **Applications & placement outcomes** chart.
   - **Opportunity by employment type** chart.
   - **Where opportunities are growing** by barangay.
   - The full 24-barangay table.
4. Click **Download CSV**.
5. Click **Print report** to show the print layout.
6. Point out the definitions panel: a vacancy record is not the same as an opening, and placements are employer-reported.

## 8. Publish an announcement

1. In the sidebar, click **Announcements**.
2. Click **Create announcement**.
3. Enter an **Announcement title**, **Notice content**, and optional **Expiry date**.
4. Click **Save notice**.
5. Expected: the notice appears in the list and on the public **PESO Services** page. It also reaches in-app notification inboxes.
6. Point out the notice: distribution is not automatic to Facebook, email, SMS, or government systems.

## 9. Check the audit log

1. In the sidebar, click **Audit log**.
2. Filter by **Actor**, **Action**, **From**, and **To**.
3. Expected: rows show when, who, action, and record.
4. Click **Export log**.
5. Explain that the log is read-only in the interface.

## 10. System settings and account

1. Click **Search your workspace…** in the header and type a page name, then click a result to jump there.
2. In the sidebar, click **System settings**.
3. Under **Reference data**, add or remove values for employment types and education levels. These feed the dropdowns used by employers and job seekers.
4. Under **Legal documents**, edit the **Privacy notice** or **Terms of Use** and save.
5. The account sections above the reference data manage notifications and privacy.
6. Click **My profile**:
   - **Personal** — update the admin's name; role and access are read-only.
   - **Account settings** — **Credentials** (password), **Two-factor authentication**, and **Sessions**.
7. Click the bell icon to review admin notifications, including the pending-accreditation badge, then open the **Notifications** sidebar item for the full inbox.
8. Point out the floating **Help** button in the corner — it opens an assistant on every page.
9. Sign out from the header.

---

## Quick reference

### Sidebar labels

| Menu item | What it is for |
| --- | --- |
| Overview | Registrations, pending accreditations, vacancies, activity |
| My profile | Admin details and credentials |
| Employer accreditation | Review documents and approve or reject employers |
| User management | Invite users, change roles, manage access, custom roles |
| Employment oversight | Current and past employment records |
| Job vacancy oversight | Approve, flag, or remove job postings |
| Applications & placements | Monitor recruitment outcomes |
| Reports & insights | Date-ranged reports, CSV download, print view |
| Announcements | Publish community notices |
| Audit log | Read-only activity history and CSV export |
| Notifications | Full notification inbox |
| System settings | Reference data and legal documents |

### Common blockers

| Situation | What the user sees | What to do |
| --- | --- | --- |
| Password forgotten | Login fails | Use **Forgot password?** and follow the reset email |
| Account exists but no profile | **Complete your registration** page | Choose the matching registration path and finish the form |
| Invite link expired | **Link expired** page | Ask an admin to send a new invite |
| Job cannot be approved | **Approve / restore** disabled | The employer must be approved and the deadline must not have passed |
| Reason rejected on review | Error asking for at least 10 characters | Enter a clear reason before rejecting or requesting documents |
| Signed in to the wrong role | Workspace opens for that role only | Sign out and use the account with the right role |
| Idle too long | **Session Expiring** dialog | Click **Stay Signed In** |

### Before you record

- One PESO admin account.
- One employer accreditation pending review with documents uploaded.
- One approved employer with a published job and at least one application.
- One application at **Placed** or **Accepted** if you want to show placement reporting.

---

## Other role guides

- [Public visitor walkthrough](public-visitor-walkthrough.md)
- [Job seeker walkthrough](job-seeker-walkthrough.md)
- [Employer walkthrough](employer-walkthrough.md)
