-- CreateEnum
CREATE TYPE "EmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "OvertimeCategory" AS ENUM ('REGULAR', 'WEEKEND', 'HOLIDAY');

-- CreateEnum
CREATE TYPE "OvertimeStatus" AS ENUM ('PENDING', 'MANAGER_APPROVED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "company_policies"
ADD COLUMN "overtimeRequireHrApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "overtimeWeekendMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 2.0;

-- CreateTable
CREATE TABLE "email_delivery_logs" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "templateKey" TEXT NOT NULL,
    "toEmail" TEXT NOT NULL,
    "recipientName" TEXT,
    "subject" TEXT NOT NULL,
    "payloadSummary" JSONB,
    "status" "EmailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "providerMessageId" TEXT,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_delivery_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_requests" (
    "id" TEXT NOT NULL,
    "requestNumber" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "attendanceRecordId" TEXT,
    "date" DATE NOT NULL,
    "category" "OvertimeCategory" NOT NULL DEFAULT 'REGULAR',
    "regularMinutes" INTEGER NOT NULL DEFAULT 0,
    "overtimeMinutes" INTEGER NOT NULL,
    "approvedMinutes" INTEGER NOT NULL DEFAULT 0,
    "rateMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.5,
    "reason" TEXT,
    "status" "OvertimeStatus" NOT NULL DEFAULT 'PENDING',
    "requiresHrApproval" BOOLEAN NOT NULL DEFAULT false,
    "isExceptionOverride" BOOLEAN NOT NULL DEFAULT false,
    "managerReviewedById" TEXT,
    "managerReviewedAt" TIMESTAMP(3),
    "managerComment" TEXT,
    "hrReviewedById" TEXT,
    "hrReviewedAt" TIMESTAMP(3),
    "hrComment" TEXT,
    "payrollRunId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "overtime_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_delivery_logs_idempotencyKey_key" ON "email_delivery_logs"("idempotencyKey");
CREATE INDEX "email_delivery_logs_status_createdAt_idx" ON "email_delivery_logs"("status", "createdAt");
CREATE INDEX "email_delivery_logs_templateKey_idx" ON "email_delivery_logs"("templateKey");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_requests_requestNumber_key" ON "overtime_requests"("requestNumber");
CREATE INDEX "overtime_requests_employeeId_status_idx" ON "overtime_requests"("employeeId", "status");
CREATE INDEX "overtime_requests_date_idx" ON "overtime_requests"("date");
CREATE UNIQUE INDEX "overtime_requests_employeeId_date_key" ON "overtime_requests"("employeeId", "date");

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_attendanceRecordId_fkey" FOREIGN KEY ("attendanceRecordId") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_managerReviewedById_fkey" FOREIGN KEY ("managerReviewedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_hrReviewedById_fkey" FOREIGN KEY ("hrReviewedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
