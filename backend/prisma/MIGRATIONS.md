# Database Migrations Guide (Prisma + PostgreSQL)

Meridian HRMS uses **versioned Prisma migrations** stored in `backend/prisma/migrations/`.

> **Important:** Do **not** use `prisma db push` in production, and **never** run `prisma migrate reset` on a production database containing real records.

---

## 1. Initial Baseline Migration (`0_init`)

`0_init/migration.sql` captures the complete schema state prior to introducing versioned migrations.

### Existing Database (Neon / Render / Local with data already present)

If your database already has the tables created earlier via `prisma db push`, **baseline** it once without dropping any data:

```bash
cd backend
npx prisma migrate resolve --applied 0_init
npx prisma migrate status
```

After baselining, `prisma migrate status` reports the database schema as up to date.

### Fresh / Empty Database

Apply all migrations cleanly from scratch:

```bash
cd backend
npm run prisma:migrate:deploy
npm run prisma:seed
```

---

## 2. Local Development Workflow

Whenever you change `backend/prisma/schema.prisma`:

1. Create and apply a new named migration locally:
   ```bash
   cd backend
   npm run prisma:migrate -- --name describe_your_change
   ```
2. Review the generated `backend/prisma/migrations/<timestamp>_describe_your_change/migration.sql` carefully for destructive SQL (`DROP TABLE`, `DROP COLUMN`, unsafe `ALTER`).
3. Regenerate Prisma Client if needed:
   ```bash
   npm run prisma:generate
   ```
4. Commit both `schema.prisma` and the new migration folder together.

---

## 3. Production Deployment (Render / Neon)

Run migrations **before** starting the updated server (e.g. Render Build/Pre-Deploy Command):

```bash
npm install && npx prisma generate && npx prisma migrate deploy
```

Or run manually from your workstation pointing `DATABASE_URL` at production:

```bash
cd backend
npm run prisma:migrate:deploy
```

---

## 4. Rollback Procedures

Prisma Migrate uses **forward-only** SQL migrations in production. If a deployed migration causes an issue:

1. **Revert the application code** to the previous working commit if the schema change is backward-compatible (additive columns/tables).
2. **Write a compensating forward migration** (preferred for production safety) that undoes the breaking change without losing unrelated writes:
   ```bash
   npx prisma migrate dev --name rollback_change_name --create-only
   # Edit migration.sql carefully to reverse only the bad change
   npx prisma migrate deploy
   ```
3. **Database snapshot restore (last resort):** If data corruption occurred, restore from your PostgreSQL provider's Point-in-Time Recovery (Neon branch restore / Render backup).
4. **If a migration failed midway (`P3009`):** Fix the underlying issue or revert the partial SQL manually, then resolve Prisma's migration record:
   ```bash
   npx prisma migrate resolve --rolled-back <migration_name>
   ```
   and re-run `npx prisma migrate deploy`.

---

## 5. CI/CD Validation

GitHub Actions (`.github/workflows/ci.yml`) runs against a disposable PostgreSQL service container on every push and pull request to `main`:

- `npx prisma validate`
- `npx prisma migrate deploy` (proves the full migration history applies cleanly from an empty DB)
- `npx prisma migrate diff --from-schema-datasource --to-schema-datamodel --exit-code` (fails if `schema.prisma` diverges from committed migrations!)
