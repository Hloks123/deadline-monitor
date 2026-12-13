# Development database backup recovery

## Current recovery-point status

The existing protected backup is retained outside Git and its prior checksum
and isolated-restore verification remain valid for that snapshot. It predates
the current Development schema and is not a current pre-migration recovery
point. No new remote Development backup was created in this batch because a
fresh capture requires separate approval. No Production or Preview project
was accessed.

The local Docker/Supabase status probe did not return within its wait and was
stopped. No local reset, restore, or migration validation was attempted. The
three pending Phase 5 migrations remain unapplied.

## Fresh Development backup checklist (not executed)

Before any separately approved migration activation:

1. Verify the CLI link ref and configured Supabase URL host both equal
   `hcphsbandxcldjpyxxod`. Do not print or store credentials in console
   output, logs, manifests, or Git.
2. Obtain explicit approval for a new remote Development capture. Create a
   timestamped destination beneath
   `%LOCALAPPDATA%\deadline-monitor\backups\development-hcphsbandxcldjpyxxod`
   and restrict its ACL to the current user and SYSTEM before writing files.
3. Use a reviewed, version-controlled backup workflow to capture full schema
   (including RLS policies and grants), all application and required auth/
   storage data, migration history, extensions, and the required non-secret
   role/membership metadata. Never capture role passwords or password hashes.
   The Supabase CLI supports `db dump --remote=hcphsbandxcldjpyxxod`,
   `--data-only`, `--role-only`, and `--schema`; no single invocation should
   be assumed to provide complete coverage. Do not use `--role-only` unless
   the approved backup workflow confirms its output contains no credentials
   or password hashes.
4. Write a manifest with per-table counts, migration versions, policy/role
   identities, storage bucket/object counts, extension versions, dump tool
   versions and file hashes. Verify hashes and ACLs without printing dump
   contents or secrets.
5. Restore only into a new isolated local PostgreSQL/Supabase environment
   bound to loopback. Preserve pre-existing Supabase-managed roles; use the
   documented `supabase_admin` restore procedure rather than replaying
   `ALTER ROLE` settings over reserved local roles. Compare schema, records,
   migration history, memberships, policies, storage metadata and extensions
   with the manifest.
6. Stop on any mismatch or restore error. Do not reset or restore over a
   remote database, apply migrations during restore, or use Production/
   Preview credentials.

This checklist is a plan only. The CLI dump commands above were not run; a
fresh backup and restore remain blocked pending approval and a working local
container.

This runbook restores the isolated Development backup into a disposable local
Supabase PostgreSQL container. It does not connect to a remote database and must
not be used to reset, migrate, or deploy a remote project.

## Backup location and files

Backups are stored outside the repository under:

`%LOCALAPPDATA%\deadline-monitor\backups\development-hcphsbandxcldjpyxxod\<timestamp>`

The directory ACL is restricted to the current Windows user and SYSTEM. The
logical restore pair is `full-schema.sql` and `full-data.sql`. Also retain
`extensions.sql`, `role-definitions.sql`, `role-membership-grants.sql`,
`roles-catalog.json`, `role-memberships.json`, `migration-history.json`,
`backup-manifest.json`, `restore-verification.json`, and `SHA256SUMS.txt`.
The earlier `database.sql` and `data.sql` files are preliminary CLI outputs;
do not use them instead of the full restore pair.

The role catalog intentionally contains no passwords or password hashes.
Supabase-managed role definitions and settings are not replayed over the local
image defaults.

## Restore procedure

Use the PostgreSQL image matching the backup source version. This backup used
`supabase/postgres:17.12.0.006`. Bind the container port to loopback only and
create a fresh database from `template0`; do not use `supabase db reset`.

The image's `postgres` role is not a superuser. The local `supabase_admin` role
is the superuser. Use `supabase_admin` for local role, extension, schema, and
data restoration. Do not use these commands or credentials against a remote
project.

1. Set `$backupDir` to the protected backup directory and create a private
   password file there. Generate the value without printing it:

   ```powershell
   $secretFile = Join-Path $backupDir 'restore-password.txt'
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $bytes = New-Object byte[] 32
   $rng.GetBytes($bytes)
   [System.IO.File]::WriteAllText(
     $secretFile,
     [Convert]::ToBase64String($bytes),
     (New-Object System.Text.UTF8Encoding($false))
   )
   $bytes = $null
   $rng.Dispose()
   ```

2. Start the isolated local container. Check `docker ps -a` first and choose an
   unused container name and loopback port if these are occupied.

   ```powershell
   $container = 'dm-dev-backup-restore'
   $mount = $secretFile + ':/run/secrets/postgres_password:ro'
   docker run -d --name $container `
     -p 127.0.0.1:55441:5432 `
     -v $mount `
     -e POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password `
     supabase/postgres:17.12.0.006
   docker exec $container pg_isready -U supabase_admin -d postgres
   ```

3. Create only missing roles, then apply the saved role memberships. These
   files operate on cluster roles in the local container's `postgres`
   database. The create script leaves existing Supabase-managed roles intact.
   The membership file uses separate PostgreSQL 17 `GRANT` statements for
   ADMIN, INHERIT, and SET options.

   ```powershell
   foreach ($file in @('role-definitions.sql', 'role-membership-grants.sql')) {
     docker cp (Join-Path $backupDir $file) "${container}:/tmp/$file"
     docker exec $container psql -v ON_ERROR_STOP=1 `
       -U supabase_admin -d postgres -f "/tmp/$file"
   }
   ```

   Do not apply `roles.sql` or `role-settings.sql` to the pre-existing managed
   roles. Those files contain `ALTER ROLE` settings; preserving the image's
   local defaults avoids changing reserved roles such as `anon`.

4. Create a new, empty restore database and apply extensions before schema and
   records:

   ```powershell
   $restoreDb = 'deadline_monitor_restore'
   docker exec $container psql -v ON_ERROR_STOP=1 `
     -U supabase_admin -d postgres `
     -c "CREATE DATABASE $restoreDb TEMPLATE template0"

   foreach ($file in @('extensions.sql', 'full-schema.sql', 'full-data.sql')) {
     docker cp (Join-Path $backupDir $file) "${container}:/tmp/$file"
     docker exec $container psql -v ON_ERROR_STOP=1 `
       -U supabase_admin -d $restoreDb -f "/tmp/$file"
   }
   ```

5. Compare the restored table row counts with `backup-manifest.json`, and check
   migration versions, role memberships, policies, storage rows, extensions,
   and `SHA256SUMS.txt`. Stop on any SQL error or mismatch; do not work around
   it by changing remote permissions, disabling RLS, or replaying migrations.

6. After verification, stop and remove only the disposable container you
   created, then delete its temporary password file. Keep the backup files and
   manifests in the protected backup directory.

## Verified backup

The existing Development backup restored successfully into an isolated local
database using the procedure above. Verification found 10 schemas, 86 tables,
and 847 records; every per-table count matched the backup manifest. All 40
captured migration versions matched. The restore contained 39 matching policy
identities and 71 RLS-enabled tables, 16 matching role privilege definitions,
and all 25 saved role memberships. Storage contained 3 buckets and 32 objects.
All 5 recorded extensions and versions were present.

This backup is a pre-migration recovery checkpoint. At the time it was
created, nine local Phase 5 migrations were pending. Since then,
`20261209130000` was already applied and the eight migrations from
`20261209131000` through `20261209181000` were applied to the specified
Development project after isolated local validation. The backup remains
available for disaster recovery into a fresh isolated database; restoring it
over the migrated live Development database would roll the database back to an
older point and requires separate authorization and data reconciliation.
