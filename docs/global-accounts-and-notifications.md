# Global Accounts and Notifications

## Current Development readiness update

The Global Notifications header now uses a dark navy background with an
accessible `Global > Notifications` breadcrumb, one page title, and the
existing tabs immediately below it. The unread bell, notification sources,
filters and actions were not redesigned.

The notification-centre migration
`20261214120000_global_notification_centre.sql` remains pending. No
notification preferences, archive state, hosted scheduler, or delivery
behavior was changed or activated. The cron routes require their server-side
bearer secret and feature gates, but this repository has no scheduler
definition; hosted scheduler settings were not checked. Static review found
that reminder processing needs an explicit active-membership review before
scheduled delivery is accepted: the task reminder processor relies on
membership foreign keys without checking `active`, and the personal reminder
processor joins membership without filtering `active`. An approved additive
database correction and verification are required before scheduling. No
reminder job was run. Authenticated
recipient, persistence, retry, and cross-Workspace behavior remain
unverified.

## Global Accounts

Global Accounts is available from the Global navigation to signed-in users
with active Workspace membership. Managers and Members use this one entry;
the duplicate client-sidebar Account link is removed. The legacy
`/client/account` URL redirects to Global Accounts. The page always exposes the
current user's own account information. Management data is returned only when
the user has an active Manager membership, and is restricted to active
Workspaces they manage. Members receive no user-management or invitation data.

The page separates **My Profile** from **Security**. Security provides password
updates and an email-change request that reauthenticates with the current
password before calling Supabase Auth. The request returns to the same-origin
Auth callback. A new address is not treated as active until Supabase confirms
the change; `/api/account` synchronizes `profiles.email` only from the
authenticated user's confirmed Auth email and only for that user's profile ID.
No application-side recovery bypass is provided. If a person cannot access
their current email or reauthenticate, they must use the approved independent
identity-verification process.

The installed Supabase Auth SDK documents its reauthentication nonce for
password changes, not email changes. Email updates therefore verify the
current password with a fresh Auth sign-in and rely on Supabase's
secure-email-change confirmations for the address update.

The hosted Supabase Auth secure-email-change and redirect-allowlist settings
were not inspected or changed. Before enabling this flow in a hosted
environment, verify those settings and require the provider's configured
confirmation process. Supabase Auth remains responsible for recording its
security events; the application does not log passwords or verification
tokens.

Managers can search active profiles, assign an existing user, or invite a new
user by email to one or more managed Workspaces. Each Workspace assignment is
submitted separately so that authorization and membership-capacity checks
remain scoped to that Workspace. The interface reports partial completion
instead of implying an all-or-nothing result. New invitations remain pending
until the invitee accepts; this flow does not create a password.

The invitation endpoint requires a configured activation-site URL. The
existing invitation schema does not record expiry or resend history, and
membership data does not currently support Team assignment. These capabilities
are not represented as complete. Account changes should be tested only with
approved Development test accounts; do not make persistent membership changes
as part of read-only acceptance.

## Global Notifications

The notification centre aggregates notification rows for the signed-in user
from their active Workspace memberships. Server queries filter by both
Workspace and recipient, and personal reminders are queried for the same user
and Workspace. Results are limited per Workspace. Failed sources are reported
as incomplete rather than treated as empty.

The current centre displays task notifications and personal reminders. Read
and unread actions use the existing notification API. Snooze, stop and restart
use existing task-lifecycle endpoints when that capability is enabled. Inbox
filters are collapsed until opened and have explicit Apply and Clear actions
with active-filter chips. **Mark visible as read** updates only the current
page's selected Workspace groups, recipient, and unarchived rows. Unread
counts refresh on focus, local notification changes, and once per minute while
the browser tab is visible.
Released notifications remain browser-local prototype data and are not part of
the server-backed aggregation. Notification categories beyond the existing
task events, category preference controls, and scheduler-driven delivery are
not complete. The reminder processor was not invoked and no external scheduler
was configured. Its recipient-query active-membership behavior still needs
review and local SQL tests before automated delivery can be accepted.

Migration
`supabase/migrations/20261214120000_global_notification_centre.sql` is
prepared but unapplied. It adds `archived_at` and per-category preference
columns and grants the service role access required by the notification
features. Archive controls and expanded preferences require both approved
schema activation and their existing feature configuration. Neither the
migration nor feature configuration was changed during this implementation.
Review the migration and confirm all referenced tables exist before any
approved Development activation; do not apply it to Production or Preview.

## Verification status

Focused automated tests cover Manager/Member account response scope,
invitation authorization and pending state, Global Team Performance tab
placement, notification response/category behavior, and sanitized Voice Notes
errors. The focused run is recorded in
`docs/phase5-final-acceptance.md`.

No live invitation, membership update, notification mutation, persistent
database test, feature-flag change, migration, or deployment was performed for
this implementation. An authenticated Development browser session was not
available for Global Accounts or Global Notifications acceptance. Treat live
role behavior, invitation delivery, notification persistence, and
cross-Workspace isolation as unverified until tested with approved accounts.
