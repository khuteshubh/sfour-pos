# Business foundation

The business profile stores the selected business type in `business_profiles`.
The migration copies the existing `businessType` setting when it is one of
GENERAL, DAIRY or SUPERMARKET. Other values fall back to GENERAL. Setup and
settings updates keep the profile and existing setting in sync.

`feature_flags` contains defaults for each business type. The current flags
are available through GET /api/settings/features. Existing screens continue
to use the business type setting until they are migrated to the flags.

## Migration backups

The packaged desktop app creates a SQLite snapshot in `migration-backups`
next to the database before invoking Prisma migrate deploy. A backup failure
stops migration startup. The snapshot uses SQLite VACUUM INTO to include
committed WAL data. Backups are retained and should be managed according to
the shop's storage and retention needs. A new database has no data to back up.

## Test a dairy database copy

From the repository root, generate the Prisma client and run

```powershell
npm run prisma:generate --workspace=apps/server
node apps/server/tests/business-migration.cjs "C:\path\to\dairy.db"
```

The test snapshots the supplied database into a temporary directory, migrates
the snapshot, checks SQLite integrity and foreign keys, compares existing
table row counts and verifies the new profile and flags. It prints the copy
location for further inspection. The supplied database is not migrated.
Review the copied data and application behavior before deploying to a shop.
