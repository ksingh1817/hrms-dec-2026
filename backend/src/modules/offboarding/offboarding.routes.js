import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { addUtcDays, calculateWorkingDays, getMonthRangeUtc, round2, toUtcDateOnly } from '../../utils/dates.js';
import { computeLeaveBalance } from '../../utils/domainLogic.js';
import { ensureActiveEmploymentCycle, getActivePolicy } from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { recordAuditLog } from '../../utils/audit.js';
import { queueEmail } from '../../services/emailService.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const createCaseSchema = z.object({
  employeeId: z.string().uuid(),
  templateId: z.string().uuid().optional().nullable(),
  type: z.enum(['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'CONTRACT_END']).optional().default('RESIGNATION'),
  reason: z.string().min(3).max(600),
  resignationDate: z.string().min(8),
  noticePeriodDays: z.number().int().min(0).max(180).optional().default(30),
  lastWorkingDate: z.string().min(8).optional(),
  rehireEligible: z.boolean().optional().default(true),
});

const updateCaseSchema = z.object({
  exitInterviewNotes: z.string().max(2000).optional().nullable(),
  exitRating: z.number().int().min(1).max(5).optional().nullable(),
  rehireEligible: z.boolean().optional(),
  settlementNotes: z.string().max(1000).optional().nullable(),
  status: z.enum(['INITIATED', 'IN_PROGRESS', 'CLEARANCE_PENDING', 'CANCELLED']).optional(),
});

const updateTaskSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED']),
  assignedToId: z.string().uuid().optional().nullable(),
  notes: z.string().max(400).optional().nullable(),
});

async function calculateSettlementPreview(employeeId, year = new Date().getUTCFullYear()) {
  const now = new Date();
  const { periodStart, periodEnd } = getMonthRangeUtc(year, now.getUTCMonth() + 1);

  const [policy, quotas, salary, payslips, unreturnedAssets, pendingFeesAgg] = await Promise.all([
    getActivePolicy(),
    prisma.leaveQuota.findMany({
      where: { employeeId, year },
      include: { leaveType: true },
    }),
    prisma.employeeSalary.findFirst({
      where: { employeeId, isActive: true },
      include: { components: { include: { component: true } } },
    }),
    prisma.payslip.findMany({
      where: {
        employeeId,
        status: { in: ['FINALIZED', 'PAID'] },
        payrollRun: { year },
      },
      select: { overdrawnLeaveDays: true },
    }),
    prisma.assetAllocation.findMany({
      where: {
        employeeId,
        status: { in: ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'] },
      },
      include: { asset: { select: { id: true, assetTag: true, name: true, status: true } } },
    }),
    prisma.assetAllocation.aggregate({
      where: { employeeId, damageFee: { gt: 0 }, payrollDeductionApplied: false },
      _sum: { damageFee: true },
    }),
  ]);

  let leaveEncashmentDays = 0;
  let totalOverdrawnYtd = 0;

  for (const q of quotas) {
    if (!q.leaveType.isPaid) continue;
    const bal = computeLeaveBalance(q, q.leaveType, policy);
    if (q.leaveType.code === 'ANNUAL' && bal.availableDays > 0) {
      leaveEncashmentDays += bal.availableDays;
    }
    if (bal.overdrawnDays > 0) {
      totalOverdrawnYtd += bal.overdrawnDays;
    }
  }

  // Prevent double-deducting overdrawn leave days already deducted in finalized/paid payroll runs!
  const alreadyDeductedOverdrawn = payslips.reduce((sum, p) => sum + Number(p.overdrawnLeaveDays || 0), 0);
  const overdrawnLeaveDeductionDays = round2(Math.max(0, totalOverdrawnYtd - alreadyDeductedOverdrawn));

  // Use dynamic working days from company policy instead of hardcoded 22
  const monthWorkingDays = calculateWorkingDays({
    startDate: periodStart,
    endDate: periodEnd,
    weekendDays: policy?.weekendDays || [0, 6],
    holidays: policy?.holidays || [],
  }).workingDays;

  const baseSalary = salary?.baseSalary || 0;
  const dailyRate = baseSalary / Math.max(1, monthWorkingDays);
  const encashmentAmount = round2(leaveEncashmentDays * dailyRate);
  const overdrawnDeduction = round2(overdrawnLeaveDeductionDays * dailyRate);
  const pendingAssetDamageFee = round2(pendingFeesAgg._sum.damageFee || 0);
  const estimatedFinalSettlement = round2(
    Math.max(0, baseSalary + encashmentAmount - overdrawnDeduction - pendingAssetDamageFee)
  );

  return {
    baseSalary: round2(baseSalary),
    monthWorkingDays,
    dailyRate: round2(dailyRate),
    leaveEncashmentDays: round2(leaveEncashmentDays),
    overdrawnLeaveDeductionDays,
    alreadyDeductedOverdrawn: round2(alreadyDeductedOverdrawn),
    encashmentAmount,
    overdrawnDeduction,
    pendingAssetDamageFee,
    unreturnedAssets,
    estimatedFinalSettlement,
  };
}

router.get(
  '/cases',
  requirePermission('offboarding:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.employeeId) where.employeeId = String(req.query.employeeId);

    const [cases, total] = await Promise.all([
      prisma.offboardingCase.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              email: true,
              status: true,
              department: { select: { name: true } },
              designation: { select: { title: true } },
            },
          },
          employmentCycle: { select: { id: true, cycleNumber: true, status: true, joinDate: true, exitDate: true } },
          initiatedBy: { select: { id: true, firstName: true, lastName: true } },
          tasks: {
            orderBy: { sortOrder: 'asc' },
            include: {
              assignedTo: { select: { id: true, firstName: true, lastName: true } },
              completedBy: { select: { id: true, firstName: true, lastName: true } },
            },
          },
        },
      }),
      prisma.offboardingCase.count({ where }),
    ]);

    const employeeIds = cases.map((c) => c.employeeId);
    const activeAllocations = employeeIds.length
      ? await prisma.assetAllocation.findMany({
          where: {
            employeeId: { in: employeeIds },
            status: { in: ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'] },
          },
          include: { asset: { select: { id: true, assetTag: true, name: true, status: true } } },
        })
      : [];
    const assetsByEmp = activeAllocations.reduce((acc, a) => {
      acc[a.employeeId] = acc[a.employeeId] || [];
      acc[a.employeeId].push(a);
      return acc;
    }, {});

    const data = cases.map((c) => {
      const totalTasks = c.tasks.length;
      const done = c.tasks.filter((t) => t.status === 'COMPLETED' || t.status === 'SKIPPED').length;
      return {
        ...c,
        unreturnedAssets: assetsByEmp[c.employeeId] || [],
        progress: { total: totalTasks, done, percent: totalTasks > 0 ? Math.round((done / totalTasks) * 100) : 0 },
      };
    });
    res.json({ success: true, data, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.get(
  '/settlement-preview/:employeeId',
  requirePermission('offboarding:read'),
  asyncHandler(async (req, res) => {
    const preview = await calculateSettlementPreview(req.params.employeeId);
    res.json({ success: true, data: preview });
  })
);

router.post(
  '/cases',
  requirePermission('offboarding:manage'),
  validate({ body: createCaseSchema }),
  asyncHandler(async (req, res) => {
    const resignationDate = toUtcDateOnly(req.body.resignationDate);
    if (!resignationDate) throw AppError.badRequest('Invalid resignation date');
    const lastWorkingDate = req.body.lastWorkingDate
      ? toUtcDateOnly(req.body.lastWorkingDate)
      : addUtcDays(resignationDate, req.body.noticePeriodDays);

    const emp = await prisma.employee.findUnique({ where: { id: req.body.employeeId } });
    if (!emp || emp.deletedAt) throw AppError.notFound('Employee not found');
    const activeCase = await prisma.offboardingCase.findFirst({
      where: {
        employeeId: emp.id,
        status: { in: ['INITIATED', 'IN_PROGRESS', 'CLEARANCE_PENDING'] },
      },
    });
    if (activeCase) {
      throw AppError.conflict('This employee already has an active offboarding case.');
    }

    const settlement = await calculateSettlementPreview(req.body.employeeId);

    const template = req.body.templateId
      ? await prisma.checklistTemplate.findFirst({
          where: { id: req.body.templateId, deletedAt: null },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        })
      : await prisma.checklistTemplate.findFirst({
          where: { type: 'OFFBOARDING', isDefault: true, isActive: true, deletedAt: null },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        });

    const created = await prisma.$transaction(async (tx) => {
      const cycle = await ensureActiveEmploymentCycle(emp, tx);
      const offboardingCase = await tx.offboardingCase.create({
        data: {
          employeeId: req.body.employeeId,
          employmentCycleId: cycle.id,
          templateId: template?.id || null,
          type: req.body.type,
          reason: req.body.reason,
          initiatedById: req.user.employeeId || null,
          resignationDate,
          noticePeriodDays: req.body.noticePeriodDays,
          lastWorkingDate,
          status: 'CLEARANCE_PENDING',
          rehireEligible: req.body.rehireEligible,
          leaveEncashmentDays: settlement.leaveEncashmentDays,
          overdrawnLeaveDeductionDays: settlement.overdrawnLeaveDeductionDays,
          pendingSettlementAmount: settlement.estimatedFinalSettlement,
          tasks: template
            ? {
                create: template.items.map((item) => ({
                  title: item.title,
                  description: item.description,
                  category: item.category,
                  dueDate: addUtcDays(lastWorkingDate, item.dueOffsetDays),
                  isMandatory: item.isMandatory,
                  sortOrder: item.sortOrder,
                })),
              }
            : undefined,
        },
        include: { employee: true, tasks: true },
      });

      await tx.employee.update({
        where: { id: req.body.employeeId },
        data: { status: 'NOTICE_PERIOD', exitDate: lastWorkingDate },
      });

      return offboardingCase;
    });

    await recordAuditLog({
      req,
      action: 'OFFBOARDING_INITIATED',
      entityType: 'OffboardingCase',
      entityId: created.id,
      summary: `Initiated ${created.type} offboarding for ${created.employee.firstName} ${created.employee.lastName}.`,
    });

    if (created.employee?.email) {
      queueEmail({
        toEmail: created.employee.email,
        recipientName: created.employee.firstName,
        templateKey: 'offboarding_initiated',
        idempotencyKey: `offb-init:${created.id}`,
        data: { lastWorkingDate: created.lastWorkingDate.toISOString().slice(0, 10) },
      });
    }

    res.status(201).json({ success: true, data: created });
  })
);

router.patch(
  '/cases/:id',
  requirePermission('offboarding:manage'),
  validate({ body: updateCaseSchema }),
  asyncHandler(async (req, res) => {
    const updated = await prisma.offboardingCase.update({
      where: { id: req.params.id },
      data: req.body,
    });
    res.json({ success: true, data: updated });
  })
);

router.patch(
  '/tasks/:taskId',
  requirePermission('offboarding:manage'),
  validate({ body: updateTaskSchema }),
  asyncHandler(async (req, res) => {
    const task = await prisma.offboardingTask.update({
      where: { id: req.params.taskId },
      data: {
        status: req.body.status,
        assignedToId: req.body.assignedToId,
        notes: req.body.notes,
        completedAt: req.body.status === 'COMPLETED' ? new Date() : null,
        completedById: req.body.status === 'COMPLETED' ? req.user.employeeId || null : null,
      },
    });
    res.json({ success: true, data: task });
  })
);

router.post(
  '/cases/:id/complete',
  requirePermission('offboarding:manage'),
  asyncHandler(async (req, res) => {
    const offCase = await prisma.offboardingCase.findUnique({
      where: { id: req.params.id },
      include: { tasks: true, employee: { include: { user: true } } },
    });
    if (!offCase) throw AppError.notFound('Offboarding case not found');

    const incomplete = offCase.tasks.filter(
      (t) => t.isMandatory && t.status !== 'COMPLETED' && t.status !== 'SKIPPED'
    );
    if (incomplete.length > 0) {
      throw AppError.badRequest(
        `Complete all mandatory clearance tasks first (${incomplete.length} remaining).`
      );
    }

    // Asset Return Clearance Gate: block completion while company assets remain unsubmitted!
    const unreturned = await prisma.assetAllocation.findMany({
      where: {
        employeeId: offCase.employeeId,
        status: { in: ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'] },
      },
      include: { asset: { select: { assetTag: true, name: true } } },
    });
    if (unreturned.length > 0) {
      const list = unreturned.map((u) => `${u.asset.assetTag} (${u.asset.name})`).join(', ');
      throw AppError.badRequest(
        `Cannot complete exit: ${unreturned.length} allocated asset(s) have not been submitted/cleared yet: ${list}`
      );
    }

    const finalStatus = offCase.type === 'TERMINATION' ? 'TERMINATED' : 'EXITED';

    const result = await prisma.$transaction(async (tx) => {
      const done = await tx.offboardingCase.update({
        where: { id: offCase.id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });

      await tx.employee.update({
        where: { id: offCase.employeeId },
        data: { status: finalStatus, exitDate: offCase.lastWorkingDate },
      });

      if (offCase.employmentCycleId) {
        await tx.employmentCycle.update({
          where: { id: offCase.employmentCycleId },
          data: {
            status: finalStatus,
            exitDate: offCase.lastWorkingDate,
            rehireEligible: offCase.rehireEligible,
          },
        });
      } else {
        await tx.employmentCycle.updateMany({
          where: { employeeId: offCase.employeeId, status: 'ACTIVE' },
          data: {
            status: finalStatus,
            exitDate: offCase.lastWorkingDate,
            rehireEligible: offCase.rehireEligible,
          },
        });
      }

      if (offCase.employee.user) {
        await tx.user.update({
          where: { id: offCase.employee.user.id },
          data: { isActive: false },
        });
        await tx.refreshToken.updateMany({
          where: { userId: offCase.employee.user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return done;
    });

    await recordAuditLog({
      req,
      action: 'OFFBOARDING_COMPLETED',
      entityType: 'OffboardingCase',
      entityId: offCase.id,
      summary: `Completed offboarding for ${offCase.employee.firstName} ${offCase.employee.lastName} -> ${finalStatus}, revoked account access.`,
    });

    res.json({ success: true, data: result });
  })
);

export default router;
