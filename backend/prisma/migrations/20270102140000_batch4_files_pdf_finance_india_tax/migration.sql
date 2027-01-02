-- CreateEnum
CREATE TYPE "FileCategory" AS ENUM ('PROFILE_PHOTO', 'RESUME', 'EMPLOYEE_DOC', 'CANDIDATE_RESUME', 'ONBOARDING_DOC', 'OFFBOARDING_DOC', 'ASSET_PHOTO', 'EXPENSE_RECEIPT', 'GENERATED_PDF', 'ATTACHMENT');
CREATE TYPE "DocumentType" AS ENUM ('PAYSLIP', 'OFFER_LETTER', 'EXPERIENCE_LETTER', 'EMPLOYMENT_VERIFICATION', 'SALARY_CERTIFICATE', 'ONBOARDING_SUMMARY');
CREATE TYPE "VariablePayType" AS ENUM ('BONUS', 'INCENTIVE', 'COMMISSION', 'ARREARS', 'RETROACTIVE', 'ONE_TIME');
CREATE TYPE "FinanceApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED');
CREATE TYPE "LoanStatus" AS ENUM ('PENDING', 'APPROVED', 'ACTIVE', 'REJECTED', 'CLOSED');
CREATE TYPE "TaxRegime" AS ENUM ('NEW', 'OLD');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN "ifscCode" TEXT;

ALTER TABLE "payslips"
ADD COLUMN "variablePayTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "reimbursementTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "loanDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "epfEmployee" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "esiEmployee" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "professionalTax" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "tdsDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "statutoryBreakdown" JSONB,
ADD COLUMN "employerContributions" JSONB;

-- CreateTable
CREATE TABLE "file_assets" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL DEFAULT 'raw',
    "format" TEXT,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "secureUrl" TEXT NOT NULL,
    "category" "FileCategory" NOT NULL DEFAULT 'ATTACHMENT',
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "uploadedById" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_assets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "generated_documents" (
    "id" TEXT NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "type" "DocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "employeeId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "fileAssetId" TEXT,
    "generatedById" TEXT,
    "eSignatureStatus" TEXT NOT NULL DEFAULT 'NOT_REQUESTED',
    "eSignatureProvider" TEXT,
    "eSignatureRef" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "variable_pay_items" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "VariablePayType" NOT NULL DEFAULT 'BONUS',
    "title" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "month" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "status" "FinanceApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "payrollRunId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "variable_pay_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "expense_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "maxAmount" DOUBLE PRECISION,
    "requiresReceipt" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "expense_claims" (
    "id" TEXT NOT NULL,
    "claimNumber" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "expenseDate" DATE NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "receiptFileId" TEXT,
    "receiptUrl" TEXT,
    "status" "FinanceApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewComment" TEXT,
    "payrollRunId" TEXT,
    "reimbursedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_claims_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "employee_loans" (
    "id" TEXT NOT NULL,
    "loanNumber" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'LOAN',
    "principalAmount" DOUBLE PRECISION NOT NULL,
    "annualInterestRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tenureMonths" INTEGER NOT NULL,
    "monthlyInstallment" DOUBLE PRECISION NOT NULL,
    "outstandingBalance" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LoanStatus" NOT NULL DEFAULT 'PENDING',
    "startMonth" INTEGER,
    "startYear" INTEGER,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reviewComment" TEXT,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_loans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "loan_repayments" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "month" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "installmentAmount" DOUBLE PRECISION NOT NULL,
    "principalPart" DOUBLE PRECISION NOT NULL,
    "interestPart" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remainingBalance" DOUBLE PRECISION NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'PAYROLL',
    "payrollRunId" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_repayments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bank_export_batches" (
    "id" TEXT NOT NULL,
    "batchCode" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'INDIA_NEFT',
    "recordCount" INTEGER NOT NULL,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "exportedById" TEXT,
    "reconciliationStatus" TEXT NOT NULL DEFAULT 'EXPORTED',
    "reconciledAt" TIMESTAMP(3),
    "checksum" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_export_batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "india_tax_configs" (
    "id" TEXT NOT NULL,
    "financialYear" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "standardDeductionNew" DOUBLE PRECISION NOT NULL DEFAULT 75000,
    "standardDeductionOld" DOUBLE PRECISION NOT NULL DEFAULT 50000,
    "rebate87aLimitNew" DOUBLE PRECISION NOT NULL DEFAULT 1200000,
    "rebate87aLimitOld" DOUBLE PRECISION NOT NULL DEFAULT 500000,
    "cessRatePercent" DOUBLE PRECISION NOT NULL DEFAULT 4,
    "newRegimeSlabs" JSONB NOT NULL,
    "oldRegimeSlabs" JSONB NOT NULL,
    "surchargeSlabs" JSONB NOT NULL,
    "epfEmployeeRate" DOUBLE PRECISION NOT NULL DEFAULT 12,
    "epfEmployerRate" DOUBLE PRECISION NOT NULL DEFAULT 12,
    "epfWageCeiling" DOUBLE PRECISION NOT NULL DEFAULT 15000,
    "epfEnforceCeiling" BOOLEAN NOT NULL DEFAULT true,
    "esiEmployeeRate" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
    "esiEmployerRate" DOUBLE PRECISION NOT NULL DEFAULT 3.25,
    "esiWageCeiling" DOUBLE PRECISION NOT NULL DEFAULT 21000,
    "professionalTaxSlabs" JSONB NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "india_tax_configs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "employee_tax_profiles" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "financialYear" TEXT NOT NULL,
    "regime" "TaxRegime" NOT NULL DEFAULT 'NEW',
    "state" TEXT NOT NULL DEFAULT 'MH',
    "panNumber" TEXT,
    "pfOptIn" BOOLEAN NOT NULL DEFAULT true,
    "esiOptIn" BOOLEAN NOT NULL DEFAULT true,
    "declared80C" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "declared80D" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "declaredHra" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "declaredOtherExemption" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_tax_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_publicId_key" ON "file_assets"("publicId");
CREATE INDEX "file_assets_entityType_entityId_idx" ON "file_assets"("entityType", "entityId");
CREATE INDEX "file_assets_category_idx" ON "file_assets"("category");

CREATE UNIQUE INDEX "generated_documents_documentNumber_key" ON "generated_documents"("documentNumber");
CREATE INDEX "generated_documents_employeeId_type_idx" ON "generated_documents"("employeeId", "type");
CREATE INDEX "generated_documents_type_createdAt_idx" ON "generated_documents"("type", "createdAt");

CREATE INDEX "variable_pay_items_employeeId_month_year_idx" ON "variable_pay_items"("employeeId", "month", "year");
CREATE INDEX "variable_pay_items_status_idx" ON "variable_pay_items"("status");

CREATE UNIQUE INDEX "expense_categories_name_key" ON "expense_categories"("name");
CREATE UNIQUE INDEX "expense_categories_code_key" ON "expense_categories"("code");

CREATE UNIQUE INDEX "expense_claims_claimNumber_key" ON "expense_claims"("claimNumber");
CREATE INDEX "expense_claims_employeeId_status_idx" ON "expense_claims"("employeeId", "status");
CREATE INDEX "expense_claims_status_idx" ON "expense_claims"("status");

CREATE UNIQUE INDEX "employee_loans_loanNumber_key" ON "employee_loans"("loanNumber");
CREATE INDEX "employee_loans_employeeId_status_idx" ON "employee_loans"("employeeId", "status");

CREATE INDEX "loan_repayments_loanId_idx" ON "loan_repayments"("loanId");

CREATE UNIQUE INDEX "bank_export_batches_batchCode_key" ON "bank_export_batches"("batchCode");
CREATE UNIQUE INDEX "bank_export_batches_checksum_key" ON "bank_export_batches"("checksum");
CREATE INDEX "bank_export_batches_payrollRunId_idx" ON "bank_export_batches"("payrollRunId");

CREATE UNIQUE INDEX "india_tax_configs_financialYear_key" ON "india_tax_configs"("financialYear");
CREATE UNIQUE INDEX "employee_tax_profiles_employeeId_financialYear_key" ON "employee_tax_profiles"("employeeId", "financialYear");

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_fileAssetId_fkey" FOREIGN KEY ("fileAssetId") REFERENCES "file_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "variable_pay_items" ADD CONSTRAINT "variable_pay_items_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "variable_pay_items" ADD CONSTRAINT "variable_pay_items_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_receiptFileId_fkey" FOREIGN KEY ("receiptFileId") REFERENCES "file_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_loans" ADD CONSTRAINT "employee_loans_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "loan_repayments" ADD CONSTRAINT "loan_repayments_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "employee_loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loan_repayments" ADD CONSTRAINT "loan_repayments_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "bank_export_batches" ADD CONSTRAINT "bank_export_batches_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_tax_profiles" ADD CONSTRAINT "employee_tax_profiles_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
