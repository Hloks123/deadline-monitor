# Workspace document upload recovery

The Phase 4 migrations and Documents interface are still under development. Do
not apply these migrations to a shared or production project until the complete
module has passed its security and acceptance checks.

Uploads use private storage and a server-only reservation for each attempt.
Only a finalized document version is readable through the storage policy.
Attempt records are retained even after cleanup, so an abandoned object remains
identifiable and private if a delayed storage write arrives after an earlier
cleanup. Each subsequent authorized upload scans up to 25 eligible attempts,
rotating through the oldest checks. It fences an expired active attempt before
removing its object and never claims a path belonging to a finalized version.
If cleanup fails, the upload reports an error and the attempt remains eligible
for a later retry.

There is no scheduled recovery worker. Without another authorized upload in the
same Workspace, an abandoned object may remain quarantined in private storage
indefinitely. This does not delete archived or finalized documents, and it is
not a retention policy for the recycle bin.

For local crash-recovery testing, use a disposable `dm-phase4-recovery` stack
with its API on `127.0.0.1:55421`, database on port `55422`, and an isolated app
on `localhost:3307`. Supply the disposable stack's keys through process
environment variables, set `DOCUMENT_PILOT_DISPOSABLE=dm-phase4-recovery`, and
run `node scripts/test-document-recovery-pilot.mjs`. The pilot creates fictional
users and Workspace data; destroy the disposable stack after testing. Never run
it against shared development or production services.
