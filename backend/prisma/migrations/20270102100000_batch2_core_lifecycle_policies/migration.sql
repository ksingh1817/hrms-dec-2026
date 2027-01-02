-- CreateEnum
CREATE TYPE "EmploymentCycleStatus" AS ENUM ('ACTIVE', 'EXITED', 'TERMINATED');

-- DropIndex
DROP INDEX "onboarding_plans_employeeId_key";

-- DropIndex
DROP INDEX "offboarding_cases_employeeId_key";

-- AlterTable
ALTER TABLE "departments" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "designations" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "shifts" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "checklist_templates" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "onboarding_plans" ADD COLUMN     "employmentCycleId" TEXT;

-- AlterTable
ALTER TABLE "offboarding_cases" ADD COLUMN     "employmentCycleId" TEXT;

-- AlterTable
ALTER TABLE "asset_categories" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateTable
CREATE TABLE "employment_cycles" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "cycleNumber" INTEGER NOT NULL DEFAULT 1,
    "employmentType" "EmploymentType" NOT NULL DEFAULT 'FULL_TIME',
    "joinDate" DATE NOT NULL,
    "exitDate" DATE,
    "status" "EmploymentCycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "rehireEligible" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employment_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "optional_holiday_selections" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "holidayId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "optional_holiday_selections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employment_cycles_employeeId_status_idx" ON "employment_cycles"("employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "employment_cycles_employeeId_cycleNumber_key" ON "employment_cycles"("employeeId", "cycleNumber");

-- CreateIndex
CREATE INDEX "optional_holiday_selections_employeeId_year_idx" ON "optional_holiday_selections"("employeeId", "year");

-- CreateIndex
CREATE UNIQUE INDEX "optional_holiday_selections_employeeId_holidayId_year_key" ON "optional_holiday_selections"("employeeId", "holidayId", "year");

-- CreateIndex
CREATE INDEX "departments_deletedAt_idx" ON "departments"("deletedAt");

-- CreateIndex
CREATE INDEX "designations_deletedAt_idx" ON "designations"("deletedAt");

-- CreateIndex
CREATE INDEX "employees_deletedAt_idx" ON "employees"("deletedAt");

-- CreateIndex
CREATE INDEX "shifts_deletedAt_idx" ON "shifts"("deletedAt");

-- CreateIndex
CREATE INDEX "checklist_templates_deletedAt_idx" ON "checklist_templates"("deletedAt");

-- CreateIndex
CREATE INDEX "onboarding_plans_employeeId_status_idx" ON "onboarding_plans"("employeeId", "status");

-- CreateIndex
CREATE INDEX "onboarding_plans_employmentCycleId_idx" ON "onboarding_plans"("employmentCycleId");

-- CreateIndex
CREATE INDEX "offboarding_cases_employeeId_status_idx" ON "offboarding_cases"("employeeId", "status");

-- CreateIndex
CREATE INDEX "offboarding_cases_employmentCycleId_idx" ON "offboarding_cases"("employmentCycleId");

-- CreateIndex
CREATE INDEX "asset_categories_deletedAt_idx" ON "asset_categories"("deletedAt");

-- CreateIndex
CREATE INDEX "assets_deletedAt_idx" ON "assets"("deletedAt");

-- AddForeignKey
ALTER TABLE "employment_cycles" ADD CONSTRAINT "employment_cycles_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "optional_holiday_selections" ADD CONSTRAINT "optional_holiday_selections_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "optional_holiday_selections" ADD CONSTRAINT "optional_holiday_selections_holidayId_fkey" FOREIGN KEY ("holidayId") REFERENCES "public_holidays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_plans" ADD CONSTRAINT "onboarding_plans_employmentCycleId_fkey" FOREIGN KEY ("employmentCycleId") REFERENCES "employment_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_employmentCycleId_fkey" FOREIGN KEY ("employmentCycleId") REFERENCES "employment_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill Cycle #1 for every existing employee (idempotent, zero data loss)
INSERT INTO "employment_cycles" ("id", "employeeId", "cycleNumber", "employmentType", "joinDate", "exitDate", "status", "rehireEligible", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    e."id",
    1,
    e."employmentType",
    e."joinDate",
    e."exitDate",
    CASE
        WHEN e."status" = 'TERMINATED' THEN 'TERMINATED'::"EmploymentCycleStatus"
        WHEN e."status" = 'EXITED' THEN 'EXITED'::"EmploymentCycleStatus"
        ELSE 'ACTIVE'::"EmploymentCycleStatus"
    END,
    COALESCE((SELECT oc."rehireEligible" FROM "offboarding_cases" oc WHERE oc."employeeId" = e."id" LIMIT 1), true),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "employees" e
WHERE NOT EXISTS (
    SELECT 1 FROM "employment_cycles" ec WHERE ec."employeeId" = e."id" AND ec."cycleNumber" = 1
);

UPDATE "onboarding_plans" op
SET "employmentCycleId" = ec."id"
FROM "employment_cycles" ec
WHERE ec."employeeId" = op."employeeId" AND ec."cycleNumber" = 1 AND op."employmentCycleId" IS NULL;

UPDATE "offboarding_cases" oc
SET "employmentCycleId" = ec."id"
FROM "employment_cycles" ec
WHERE ec."employeeId" = oc."employeeId" AND ec."cycleNumber" = 1 AND oc."employmentCycleId" IS NULL;
