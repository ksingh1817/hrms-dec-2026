import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { addUtcDays, round2, toUtcDateOnly } from '../../utils/dates.js';
import { computeLeaveBalance } from '../../utils/domainLogic.js';
import { getActivePolicy } from '../../utils/policyHelper.js';
import { recordAuditLog } from '../../utils/audit.js';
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
  const [policy, quotas, salary] = await Promise.all([
    getActivePolicy(),
    prisma.leaveQuota.findMany({
      where: { employeeId, year },
      include: { leaveType: true },
    }),
    prisma.employeeSalary.findFirst({
      where: { employeeId, isActive: true },
      include: { components: { include: { component: true } } },
    }),
  ]);

  let leaveEncashmentDays = 0;
  let overdrawnLeaveDeductionDays = 0;

  for (const q of quotas) {
    if (!q.leaveType.isPaid) continue;
    const bal = computeLeaveBalance(q, q.leaveType, policy);
    if (q.leaveType.code === 'ANNUAL' && bal.availableDays > 0) {
      leaveEncashmentDays += bal.availableDays;
    }
    if (bal.overdrawnDays > 0) {
      overdrawnLeaveDeductionDays += bal.overdrawnDays;
    }
  }

  const baseSalary = salary?.baseSalary || 0;
  const dailyRate = baseSalary / 22;
  const encashmentAmount = round2(leaveEncashmentDays * dailyRate);
  const overdrawnDeduction = round2(overdrawnLeaveDeductionDays * dailyRate);
  const estimatedFinalSettlement = round2(baseSalary + encashmentAmount - overdrawnDeduction);

  return {
    baseSalary: round2(baseSalary),
    dailyRate: round2(dailyRate),
    leaveEncashmentDays: round2(leaveEncashmentDays),
    overdrawnLeaveDeductionDays: round2(overdrawnLeaveDeductionDays),
    encashmentAmount,
    overdrawnDeduction,
    estimatedFinalSettlement,
  };
}

router.get(
  '/cases',
  requirePermission('offboarding:read'),
  asyncHandler(async (req, res) => {
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    const cases = await prisma.offboardingCase.findMany({
      where,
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
        initiatedBy: { select: { id: true, firstName: true, lastName: true } },
        tasks: {
          orderBy: { sortOrder: 'asc' },
          include: {
            assignedTo: { select: { id: true, firstName: true, lastName: true } },
            completedBy: { select: { id: true, firstName: true, lastName: true } },
          },
        },
      },
    });

    const data = cases.map((c) => {
      const total = c.tasks.length;
      const done = c.tasks.filter((t) => t.status === 'COMPLETED' || t.status === 'SKIPPED').length;
      return {
        ...c,
        progress: { total, done, percent: total > 0 ? Math.round((done / total) * 100) : 0 },
      };
    });
    res.json({ success: true, data });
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

    const settlement = await calculateSettlementPreview(req.body.employeeId);

    const template = req.body.templateId
      ? await prisma.checklistTemplate.findUnique({
          where: { id: req.body.templateId },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        })
      : await prisma.checklistTemplate.findFirst({
          where: { type: 'OFFBOARDING', isDefault: true, isActive: true },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        });

    const created = await prisma.$transaction(async (tx) => {
      const offboardingCase = await tx.offboardingCase.create({
        data: {
          employeeId: req.body.employeeId,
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
