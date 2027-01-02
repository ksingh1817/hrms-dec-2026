import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { formatIsoDate, round2, toUtcDateOnly } from '../../utils/dates.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { assertNotSelfAction } from '../../utils/scoping.js';
import { recordAuditLog } from '../../utils/audit.js';
import { DEFAULT_INDIA_TAX_CONFIG_FY2627, calculateIndiaStatutory } from '../../services/indiaPayrollEngine.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

function maskAccountNumber(acc) {
  const s = String(acc || '');
  if (!s) return '';
  if (s.length <= 4) return s;
  return `${'*'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
}

function csvCell(v) {
  const s = String(v ?? '').replaceAll('"', '""');
  return `"${s}"`;
}

// ---------------------------------------------------------------------------
// Variable Pay (Bonuses, Incentives, Commissions, Arrears, Retroactive)
// ---------------------------------------------------------------------------

const variablePaySchema = z.object({
  employeeId: z.string().uuid(),
  type: z.enum(['BONUS', 'INCENTIVE', 'COMMISSION', 'ARREARS', 'RETROACTIVE', 'ONE_TIME']).default('BONUS'),
  title: z.string().min(2).max(160),
  amount: z.number().positive(),
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
  isTaxable: z.boolean().optional().default(true),
  notes: z.string().max(400).optional().nullable(),
});

const reviewActionSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  comment: z.string().max(400).optional().nullable(),
});

router.get(
  '/variable-pay',
  requireAnyPermission('payroll:read_own', 'payroll:read_all', 'payroll:manage'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const canReadAll = hasPermission(req.user, 'payroll:read_all') || hasPermission(req.user, 'payroll:manage');
    const where = {};
    if (!canReadAll || req.query.scope === 'me') {
      if (!req.user.employeeId) return res.json({ success: true, data: [], meta: buildPaginationMeta(0, page, limit) });
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.year) where.year = Number(req.query.year);
    if (req.query.month) where.month = Number(req.query.month);

    const [items, total] = await Promise.all([
      prisma.variablePayItem.findMany({
        where,
        skip,
        take,
        orderBy: [{ year: 'desc' }, { month: 'desc' }, { createdAt: 'desc' }],
        include: { employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
      }),
      prisma.variablePayItem.count({ where }),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/variable-pay',
  requirePermission('payroll:manage'),
  validate({ body: variablePaySchema }),
  asyncHandler(async (req, res) => {
    const item = await prisma.variablePayItem.create({
      data: { ...req.body, status: 'PENDING' },
      include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
    });
    await recordAuditLog({
      req,
      action: 'VARIABLE_PAY_CREATED',
      entityType: 'VariablePayItem',
      entityId: item.id,
      summary: `Created ${item.type} "${item.title}" for ${item.employee.firstName} ${item.employee.lastName} (${item.month}/${item.year}).`,
    });
    res.status(201).json({ success: true, data: item });
  })
);

router.post(
  '/variable-pay/:id/review',
  requirePermission('payroll:manage'),
  validate({ body: reviewActionSchema }),
  asyncHandler(async (req, res) => {
    const item = await prisma.variablePayItem.findUnique({ where: { id: req.params.id } });
    if (!item) throw AppError.notFound('Variable pay item not found');
    assertNotSelfAction(req.user, item.employeeId, 'approve');
    if (item.status !== 'PENDING') throw AppError.badRequest(`Item is already ${item.status}`);

    const status = req.body.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await prisma.variablePayItem.update({
      where: { id: item.id },
      data: { status, approvedById: req.user.id, approvedAt: new Date(), notes: req.body.comment ?? item.notes },
    });
    await recordAuditLog({
      req,
      action: `VARIABLE_PAY_${status}`,
      entityType: 'VariablePayItem',
      entityId: item.id,
      summary: `${status} variable pay "${item.title}".`,
    });
    res.json({ success: true, data: updated });
  })
);

router.delete(
  '/variable-pay/:id',
  requirePermission('payroll:manage'),
  asyncHandler(async (req, res) => {
    const item = await prisma.variablePayItem.findUnique({ where: { id: req.params.id } });
    if (!item) throw AppError.notFound('Variable pay item not found');
    if (item.status === 'PAID') throw AppError.badRequest('Cannot delete already paid variable pay');
    await prisma.variablePayItem.delete({ where: { id: item.id } });
    res.json({ success: true, message: 'Variable pay item removed' });
  })
);

// ---------------------------------------------------------------------------
// Expense Categories & Claims (Receipts via Cloudinary Sec 8)
// ---------------------------------------------------------------------------

const expenseCategorySchema = z.object({
  name: z.string().min(2).max(80),
  code: z.string().min(2).max(20),
  maxAmount: z.number().positive().optional().nullable(),
  requiresReceipt: z.boolean().optional().default(true),
});

const expenseClaimSchema = z.object({
  categoryId: z.string().uuid(),
  title: z.string().min(2).max(160),
  description: z.string().max(500).optional().nullable(),
  expenseDate: z.string().min(8),
  amount: z.number().positive(),
  currency: z.string().max(5).optional().default('INR'),
  receiptFileId: z.string().uuid().optional().nullable(),
  receiptUrl: z.string().url().optional().nullable(),
});

router.get(
  '/expenses/categories',
  asyncHandler(async (_req, res) => {
    const cats = await prisma.expenseCategory.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    res.json({ success: true, data: cats });
  })
);

router.post(
  '/expenses/categories',
  requireAnyPermission('payroll:manage', 'policies:manage'),
  validate({ body: expenseCategorySchema }),
  asyncHandler(async (req, res) => {
    const cat = await prisma.expenseCategory.create({
      data: { ...req.body, code: req.body.code.toUpperCase() },
    });
    res.status(201).json({ success: true, data: cat });
  })
);

router.get(
  '/expenses',
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const canReadAll = hasPermission(req.user, 'payroll:read_all') || hasPermission(req.user, 'payroll:manage') || hasPermission(req.user, 'employees:manage');
    const where = {};
    if (!canReadAll || req.query.scope === 'me') {
      if (!req.user.employeeId) return res.json({ success: true, data: [], meta: buildPaginationMeta(0, page, limit) });
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }
    if (req.query.status) where.status = String(req.query.status);

    const [claims, total] = await Promise.all([
      prisma.expenseClaim.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          category: { select: { id: true, name: true, code: true } },
          receiptFile: { select: { id: true, originalName: true, secureUrl: true, mimeType: true } },
        },
      }),
      prisma.expenseClaim.count({ where }),
    ]);
    res.json({ success: true, data: claims, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/expenses',
  validate({ body: expenseClaimSchema }),
  asyncHandler(async (req, res) => {
    if (!req.user.employeeId) throw AppError.badRequest('No employee profile linked');
    const category = await prisma.expenseCategory.findUnique({ where: { id: req.body.categoryId } });
    if (!category || !category.isActive) throw AppError.badRequest('Expense category not found');
    if (category.maxAmount && req.body.amount > category.maxAmount) {
      throw AppError.badRequest(`Amount exceeds category limit (${category.maxAmount}).`);
    }
    if (category.requiresReceipt && !req.body.receiptFileId && !req.body.receiptUrl) {
      throw AppError.badRequest(`A receipt attachment is required for ${category.name} claims.`);
    }

    const expenseDate = toUtcDateOnly(req.body.expenseDate);
    if (!expenseDate) throw AppError.badRequest('Invalid expense date');

    const count = await prisma.expenseClaim.count();
    const claimNumber = `EXP-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;

    const claim = await prisma.expenseClaim.create({
      data: {
        claimNumber,
        employeeId: req.user.employeeId,
        categoryId: category.id,
        title: req.body.title,
        description: req.body.description,
        expenseDate,
        amount: round2(req.body.amount),
        currency: req.body.currency,
        receiptFileId: req.body.receiptFileId || null,
        receiptUrl: req.body.receiptUrl || null,
        status: 'PENDING',
      },
      include: { category: true, receiptFile: true },
    });

    await recordAuditLog({
      req,
      action: 'EXPENSE_CLAIM_SUBMITTED',
      entityType: 'ExpenseClaim',
      entityId: claim.id,
      summary: `Submitted expense claim ${claim.claimNumber} (${claim.title}).`,
    });
    res.status(201).json({ success: true, data: claim });
  })
);

router.post(
  '/expenses/:id/review',
  requireAnyPermission('payroll:manage', 'employees:manage'),
  validate({ body: reviewActionSchema }),
  asyncHandler(async (req, res) => {
    const claim = await prisma.expenseClaim.findUnique({ where: { id: req.params.id } });
    if (!claim) throw AppError.notFound('Expense claim not found');
    assertNotSelfAction(req.user, claim.employeeId, 'review');
    if (claim.status !== 'PENDING') throw AppError.badRequest(`Claim is already ${claim.status}`);

    const status = req.body.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await prisma.expenseClaim.update({
      where: { id: claim.id },
      data: { status, reviewedById: req.user.id, reviewedAt: new Date(), reviewComment: req.body.comment || null },
    });
    await recordAuditLog({
      req,
      action: `EXPENSE_${status}`,
      entityType: 'ExpenseClaim',
      entityId: claim.id,
      summary: `${status} expense claim ${claim.claimNumber}.`,
    });
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/expenses/:id/mark-paid',
  requirePermission('payroll:manage'),
  asyncHandler(async (req, res) => {
    const claim = await prisma.expenseClaim.findUnique({ where: { id: req.params.id } });
    if (!claim) throw AppError.notFound('Expense claim not found');
    if (claim.status !== 'APPROVED') throw AppError.badRequest('Approve the claim before marking reimbursed');
    const updated = await prisma.expenseClaim.update({
      where: { id: claim.id },
      data: { status: 'PAID', reimbursedAt: new Date() },
    });
    res.json({ success: true, data: updated });
  })
);

// ---------------------------------------------------------------------------
// Loans & Salary Advances
// ---------------------------------------------------------------------------

const loanSchema = z.object({
  type: z.enum(['LOAN', 'SALARY_ADVANCE']).default('LOAN'),
  principalAmount: z.number().positive(),
  annualInterestRate: z.number().min(0).max(36).optional().default(0),
  tenureMonths: z.number().int().min(1).max(60),
  reason: z.string().min(3).max(500),
});

function computeMonthlyInstallment(principal, annualRate, months) {
  const p = Number(principal);
  const n = Math.max(1, Number(months));
  const r = Number(annualRate || 0) / 12 / 100;
  if (r <= 0) return round2(p / n);
  const pow = (1 + r) ** n;
  return round2((p * r * pow) / (pow - 1));
}

router.get(
  '/loans',
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const canReadAll = hasPermission(req.user, 'payroll:read_all') || hasPermission(req.user, 'payroll:manage');
    const where = {};
    if (!canReadAll || req.query.scope === 'me') {
      if (!req.user.employeeId) return res.json({ success: true, data: [], meta: buildPaginationMeta(0, page, limit) });
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }
    if (req.query.status) where.status = String(req.query.status);

    const [loans, total] = await Promise.all([
      prisma.employeeLoan.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          repayments: { orderBy: { paidAt: 'desc' }, take: 12 },
        },
      }),
      prisma.employeeLoan.count({ where }),
    ]);
    res.json({ success: true, data: loans, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/loans',
  validate({ body: loanSchema }),
  asyncHandler(async (req, res) => {
    if (!req.user.employeeId) throw AppError.badRequest('No employee profile linked');
    const count = await prisma.employeeLoan.count();
    const loanNumber = `LN-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;
    const monthlyInstallment = computeMonthlyInstallment(req.body.principalAmount, req.body.annualInterestRate, req.body.tenureMonths);

    const loan = await prisma.employeeLoan.create({
      data: {
        loanNumber,
        employeeId: req.user.employeeId,
        type: req.body.type,
        principalAmount: round2(req.body.principalAmount),
        annualInterestRate: Number(req.body.annualInterestRate || 0),
        tenureMonths: req.body.tenureMonths,
        monthlyInstallment,
        outstandingBalance: round2(req.body.principalAmount),
        reason: req.body.reason,
        status: 'PENDING',
      },
    });
    await recordAuditLog({
      req,
      action: 'LOAN_REQUESTED',
      entityType: 'EmployeeLoan',
      entityId: loan.id,
      summary: `Requested ${loan.type} ${loan.loanNumber} (${loan.tenureMonths} months).`,
    });
    res.status(201).json({ success: true, data: loan });
  })
);

router.post(
  '/loans/:id/review',
  requirePermission('payroll:manage'),
  validate({ body: reviewActionSchema }),
  asyncHandler(async (req, res) => {
    const loan = await prisma.employeeLoan.findUnique({ where: { id: req.params.id } });
    if (!loan) throw AppError.notFound('Loan not found');
    assertNotSelfAction(req.user, loan.employeeId, 'approve');
    if (loan.status !== 'PENDING') throw AppError.badRequest(`Loan is already ${loan.status}`);

    const now = new Date();
    const nextStatus = req.body.action === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
    const updated = await prisma.employeeLoan.update({
      where: { id: loan.id },
      data: {
        status: nextStatus,
        approvedById: req.user.id,
        approvedAt: now,
        reviewComment: req.body.comment || null,
        ...(nextStatus === 'ACTIVE' ? { startMonth: now.getUTCMonth() + 1, startYear: now.getUTCFullYear() } : {}),
      },
    });
    await recordAuditLog({
      req,
      action: `LOAN_${nextStatus}`,
      entityType: 'EmployeeLoan',
      entityId: loan.id,
      summary: `${nextStatus} loan ${loan.loanNumber}.`,
    });
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/loans/:id/early-settle',
  requirePermission('payroll:manage'),
  asyncHandler(async (req, res) => {
    const loan = await prisma.employeeLoan.findUnique({ where: { id: req.params.id } });
    if (!loan) throw AppError.notFound('Loan not found');
    if (loan.status !== 'ACTIVE' || loan.outstandingBalance <= 0) {
      throw AppError.badRequest('Only active loans with outstanding balance can be settled');
    }
    const now = new Date();
    const settled = await prisma.$transaction(async (tx) => {
      await tx.loanRepayment.create({
        data: {
          loanId: loan.id,
          month: now.getUTCMonth() + 1,
          year: now.getUTCFullYear(),
          installmentAmount: loan.outstandingBalance,
          principalPart: loan.outstandingBalance,
          interestPart: 0,
          remainingBalance: 0,
          type: 'EARLY_SETTLEMENT',
        },
      });
      return tx.employeeLoan.update({
        where: { id: loan.id },
        data: { outstandingBalance: 0, status: 'CLOSED', settledAt: now },
      });
    });
    await recordAuditLog({
      req,
      action: 'LOAN_EARLY_SETTLED',
      entityType: 'EmployeeLoan',
      entityId: loan.id,
      summary: `Early-settled loan ${loan.loanNumber}.`,
    });
    res.json({ success: true, data: settled });
  })
);

// ---------------------------------------------------------------------------
// India NEFT Bank Disbursement Exports
// ---------------------------------------------------------------------------

const neftExportSchema = z.object({
  payrollRunId: z.string().uuid(),
  debitAccountNumber: z.string().min(6).max(30).optional().default('000000000000'),
  companyCode: z.string().max(20).optional().default('MERIDIAN'),
});

router.get(
  '/bank-exports',
  requirePermission('payroll:read_all'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const [batches, total] = await Promise.all([
      prisma.bankExportBatch.findMany({
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: { payrollRun: { select: { runCode: true, month: true, year: true, status: true } } },
      }),
      prisma.bankExportBatch.count(),
    ]);
    res.json({ success: true, data: batches, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/bank-exports/neft',
  requirePermission('payroll:manage'),
  validate({ body: neftExportSchema }),
  asyncHandler(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({
      where: { id: req.body.payrollRunId },
      include: {
        payslips: {
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                bankName: true,
                bankAccountNumber: true,
                ifscCode: true,
                email: true,
              },
            },
          },
        },
      },
    });
    if (!run) throw AppError.notFound('Payroll run not found');
    if (!['APPROVED', 'PAID'].includes(run.status)) {
      throw AppError.badRequest('Approve the payroll run before generating an India NEFT bank export file.');
    }

    const payableSlips = run.payslips.filter((s) => s.netPay > 0);
    if (payableSlips.length === 0) throw AppError.badRequest('No positive net-pay payslips in this run');

    const totalAmount = round2(payableSlips.reduce((sum, s) => sum + s.netPay, 0));
    const checksum = createHash('sha256')
      .update(`${run.id}:INDIA_NEFT:${payableSlips.map((s) => `${s.id}:${s.netPay}`).join('|')}`)
      .digest('hex');

    const existingBatch = await prisma.bankExportBatch.findUnique({ where: { checksum } });
    if (existingBatch) {
      throw AppError.conflict(`Duplicate bank export blocked — batch ${existingBatch.batchCode} already exported this exact payroll run.`);
    }

    const missingBank = payableSlips.filter((s) => !s.employee.bankAccountNumber || !s.employee.ifscCode);
    const batchCode = `NEFT-${run.year}${String(run.month).padStart(2, '0')}-${Date.now().toString().slice(-4)}`;
    const valueDate = formatIsoDate(new Date());

    const header = [
      'TransactionType', 'BatchCode', 'ValueDate', 'DebitAccount',
      'BeneficiaryName', 'BeneficiaryCode', 'BeneficiaryAccount', 'IFSC',
      'BankName', 'Amount', 'Currency', 'Narration', 'Email', 'ValidationStatus',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const s of payableSlips) {
      const e = s.employee;
      const validStatus = e.bankAccountNumber && e.ifscCode ? 'READY' : 'MISSING_BANK_OR_IFSC';
      lines.push(
        [
          'NEFT',
          batchCode,
          valueDate,
          req.body.debitAccountNumber,
          `${e.firstName} ${e.lastName}`,
          e.employeeCode,
          e.bankAccountNumber || '',
          (e.ifscCode || '').toUpperCase(),
          e.bankName || '',
          s.netPay.toFixed(2),
          'INR',
          `${req.body.companyCode} Salary ${String(run.month).padStart(2, '0')}/${run.year}`,
          e.email || '',
          validStatus,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const batch = await prisma.bankExportBatch.create({
      data: {
        batchCode,
        payrollRunId: run.id,
        format: 'INDIA_NEFT',
        recordCount: payableSlips.length,
        totalAmount,
        exportedById: req.user.id,
        checksum,
      },
    });

    await recordAuditLog({
      req,
      action: 'BANK_EXPORT_NEFT_CREATED',
      entityType: 'BankExportBatch',
      entityId: batch.id,
      summary: `Exported India NEFT batch ${batchCode} for ${run.runCode} (${payableSlips.length} records, debit acct ${maskAccountNumber(req.body.debitAccountNumber)}, ${missingBank.length} missing bank/IFSC).`,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('X-Batch-Code', batchCode);
    res.setHeader('Content-Disposition', `attachment; filename="${batchCode}.csv"`);
    res.send(lines.join('\n'));
  })
);

router.patch(
  '/bank-exports/:id/reconcile',
  requirePermission('payroll:manage'),
  validate({ body: z.object({ reconciliationStatus: z.enum(['EXPORTED', 'RECONCILED', 'FAILED']) }) }),
  asyncHandler(async (req, res) => {
    const batch = await prisma.bankExportBatch.update({
      where: { id: req.params.id },
      data: {
        reconciliationStatus: req.body.reconciliationStatus,
        reconciledAt: req.body.reconciliationStatus === 'RECONCILED' ? new Date() : null,
      },
    });
    res.json({ success: true, data: batch });
  })
);

// ---------------------------------------------------------------------------
// India Statutory Tax & Compliance (Sec 12)
// ---------------------------------------------------------------------------

const taxConfigSchema = z.object({
  financialYear: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-YY format, e.g. 2026-27'),
  effectiveFrom: z.string().min(8),
  effectiveTo: z.string().optional().nullable(),
  isActive: z.boolean().optional().default(true),
  standardDeductionNew: z.number().min(0),
  standardDeductionOld: z.number().min(0),
  rebate87aLimitNew: z.number().min(0),
  rebate87aLimitOld: z.number().min(0),
  cessRatePercent: z.number().min(0).max(20),
  newRegimeSlabs: z.array(z.any()).min(1),
  oldRegimeSlabs: z.array(z.any()).min(1),
  surchargeSlabs: z.array(z.any()),
  epfEmployeeRate: z.number().min(0).max(30),
  epfEmployerRate: z.number().min(0).max(30),
  epfWageCeiling: z.number().min(0),
  epfEnforceCeiling: z.boolean(),
  esiEmployeeRate: z.number().min(0).max(10),
  esiEmployerRate: z.number().min(0).max(10),
  esiWageCeiling: z.number().min(0),
  professionalTaxSlabs: z.record(z.array(z.any())),
  notes: z.string().max(500).optional().nullable(),
});

const taxProfileSchema = z.object({
  financialYear: z.string().regex(/^\d{4}-\d{2}$/).default('2026-27'),
  regime: z.enum(['NEW', 'OLD']).default('NEW'),
  state: z.string().min(2).max(5).default('MH'),
  panNumber: z.string().max(20).optional().nullable(),
  pfOptIn: z.boolean().optional().default(true),
  esiOptIn: z.boolean().optional().default(true),
  declared80C: z.number().min(0).max(500000).optional().default(0),
  declared80D: z.number().min(0).max(200000).optional().default(0),
  declaredHra: z.number().min(0).optional().default(0),
  declaredOtherExemption: z.number().min(0).optional().default(0),
});

router.get(
  '/tax/configs',
  requireAnyPermission('payroll:read_own', 'payroll:read_all', 'payroll:manage'),
  asyncHandler(async (_req, res) => {
    const configs = await prisma.indiaTaxConfig.findMany({ orderBy: { effectiveFrom: 'desc' } });
    res.json({
      success: true,
      data: configs.length ? configs : [DEFAULT_INDIA_TAX_CONFIG_FY2627],
      usingReferenceDefault: configs.length === 0,
    });
  })
);

router.post(
  '/tax/configs',
  requirePermission('payroll:manage'),
  validate({ body: taxConfigSchema }),
  asyncHandler(async (req, res) => {
    const effectiveFrom = toUtcDateOnly(req.body.effectiveFrom);
    if (!effectiveFrom) throw AppError.badRequest('Invalid effectiveFrom date');
    const created = await prisma.indiaTaxConfig.create({
      data: {
        ...req.body,
        effectiveFrom,
        effectiveTo: req.body.effectiveTo ? toUtcDateOnly(req.body.effectiveTo) : null,
      },
    });
    await recordAuditLog({
      req,
      action: 'INDIA_TAX_CONFIG_CREATED',
      entityType: 'IndiaTaxConfig',
      entityId: created.id,
      summary: `Created India statutory tax config for FY ${created.financialYear}.`,
    });
    res.status(201).json({ success: true, data: created });
  })
);

router.patch(
  '/tax/configs/:id',
  requirePermission('payroll:manage'),
  validate({ body: taxConfigSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.effectiveFrom) data.effectiveFrom = toUtcDateOnly(data.effectiveFrom);
    if (data.effectiveTo) data.effectiveTo = toUtcDateOnly(data.effectiveTo);
    const updated = await prisma.indiaTaxConfig.update({ where: { id: req.params.id }, data });
    await recordAuditLog({
      req,
      action: 'INDIA_TAX_CONFIG_UPDATED',
      entityType: 'IndiaTaxConfig',
      entityId: updated.id,
      summary: `Updated India statutory tax config for FY ${updated.financialYear}.`,
    });
    res.json({ success: true, data: updated });
  })
);

router.get(
  '/tax/profiles',
  requireAnyPermission('payroll:read_own', 'payroll:read_all', 'payroll:manage'),
  asyncHandler(async (req, res) => {
    const canReadAll = hasPermission(req.user, 'payroll:read_all') || hasPermission(req.user, 'payroll:manage');
    const where = {};
    if (!canReadAll) {
      if (!req.user.employeeId) return res.json({ success: true, data: [] });
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }
    if (req.query.financialYear) where.financialYear = String(req.query.financialYear);

    const profiles = await prisma.employeeTaxProfile.findMany({
      where,
      include: { employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
    });
    res.json({ success: true, data: profiles });
  })
);

router.put(
  '/tax/profiles/:employeeId',
  requireAnyPermission('payroll:read_own', 'payroll:manage'),
  validate({ body: taxProfileSchema }),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'payroll:manage');
    if (!canManage && req.params.employeeId !== req.user.employeeId) {
      throw AppError.forbidden('You can only update your own tax declaration');
    }
    const profile = await prisma.employeeTaxProfile.upsert({
      where: {
        employeeId_financialYear: {
          employeeId: req.params.employeeId,
          financialYear: req.body.financialYear,
        },
      },
      update: { ...req.body, state: req.body.state.toUpperCase() },
      create: {
        employeeId: req.params.employeeId,
        ...req.body,
        state: req.body.state.toUpperCase(),
      },
    });
    await recordAuditLog({
      req,
      action: 'TAX_PROFILE_UPDATED',
      entityType: 'EmployeeTaxProfile',
      entityId: profile.id,
      summary: `Updated India tax declaration (FY ${profile.financialYear}, ${profile.regime} regime, ${profile.state}).`,
    });
    res.json({ success: true, data: profile });
  })
);

router.post(
  '/tax/preview',
  validate({
    body: z.object({
      monthlyBase: z.number().min(0),
      monthlyGross: z.number().min(0),
      financialYear: z.string().optional().default('2026-27'),
      regime: z.enum(['NEW', 'OLD']).optional().default('NEW'),
      state: z.string().optional().default('MH'),
      pfOptIn: z.boolean().optional().default(true),
      esiOptIn: z.boolean().optional().default(true),
      declared80C: z.number().min(0).optional().default(0),
      declared80D: z.number().min(0).optional().default(0),
      declaredHra: z.number().min(0).optional().default(0),
      declaredOtherExemption: z.number().min(0).optional().default(0),
    }),
  }),
  asyncHandler(async (req, res) => {
    const dbConfig = await prisma.indiaTaxConfig.findFirst({
      where: { financialYear: req.body.financialYear, isActive: true },
    });
    const result = calculateIndiaStatutory({
      monthlyBase: req.body.monthlyBase,
      monthlyGross: req.body.monthlyGross,
      config: dbConfig || DEFAULT_INDIA_TAX_CONFIG_FY2627,
      profile: req.body,
    });
    res.json({ success: true, data: result });
  })
);

export default router;
