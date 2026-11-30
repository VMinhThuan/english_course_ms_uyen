# Round 2 index readiness

The release adds indexes for Student Management and generic learning-session tracking. Production Mongoose `autoIndex` is disabled, so index state must be checked explicitly.

## Read-only inventory

Run from `backend/`:

```bash
npm run round2:indexes
```

The command is dry-run by default. It reports collection existence, every index declared by the release models, key order, uniqueness, partial filters, TTL values when present, missing indexes, conflicts, and duplicate rows that would prevent a unique index.

## Apply procedure

1. Take a verified MongoDB backup and record the backup identifier.
2. Run the dry-run against the intended staging database.
3. Resolve every duplicate/conflict reported by the dry-run.
4. Review the JSON output and confirm the database name.
5. Apply only in verified staging:

```bash
APP_ENV=staging MONGODB_URI="<staging-uri>" npm run round2:indexes -- --apply
```

The script never drops collections or indexes and never deletes or updates data. Apply mode only creates missing declared indexes and refuses to run when duplicate guards fail. It is not a production migration command.

## Rollback

The script has no destructive rollback operation. If an applied index causes an operational issue, stop new writes if required, preserve the backup, and use an approved MongoDB change procedure to remove only the named index after review. Do not drop collections and do not restore over production without an approved recovery decision.
