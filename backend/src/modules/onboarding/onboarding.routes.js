import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { addUtcDays, toUtcDateOnly } from '../../utils/dates.js';
import { ensureActiveEmploymentCycle } from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { buildSoftDeleteWhere, restoreData, softDeleteData } from '../../utils/softDelete.js';
import { recordAuditLog } from '../../utils/audit.js';
import { queueEmail } from '../../services/emailService.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const templateItemSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().max(400).optional().nullable(),
  category: z.enum(['HR', 'IT', 'FINANCE', 'MANAGER', 'EMPLOYEE', 'ADMIN']).optional().default('HR'),
  ownerRole: z.string().max(40).optional().default('hr'),
  dueOffsetDays: z.number().int().min(-30).max(90).optional().default(0),
  isMandatory: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

const templateSchema = z.object({
  name: z.string().min(2).max(120),
  type: z.enum(['ONBOARDING', 'OFFBOARDING']),
  description: z.string().max(400).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  isDefault: z.boolean().optional().default(false),
  items: z.array(templateItemSchema).min(1),
});

const createPlanSchema = z.object({
  employeeId: z.string().uuid(),
  templateId: z.string().uuid().optional().nullable(),
  startDate: z.string().min(8),
  targetCompletionDate: z.string().min(8).optional(),
  buddyId: z.string().uuid().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

const updateTaskSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED']),
  assignedToId: z.string().uuid().optional().nullable(),
  notes: z.string().max(400).optional().nullable(),
});

// Templates (shared endpoint for onboarding/offboarding)
router.get(
  '/templates',
  requirePermission('onboarding:read'),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'onboarding:manage');
    const where = { ...buildSoftDeleteWhere(req.query, canManage) };
    if (req.query.type) where.type = String(req.query.type);
    const templates = await prisma.checklistTemplate.findMany({
      where,
      orderBy: [{ type: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    res.json({ success: true, data: templates });
  })
);

router.post(
  '/templates',
  requirePermission('onboarding:manage'),
  validate({ body: templateSchema }),
  asyncHandler(async (req, res) => {
    const template = await prisma.checklistTemplate.create({
      data: {
        name: req.body.name,
        type: req.body.type,
        description: req.body.description,
        departmentId: req.body.departmentId || null,
        isDefault: req.body.isDefault,
        items: {
          create: req.body.items.map((item, idx) => ({ ...item, sortOrder: item.sortOrder || idx + 1 })),
        },
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    res.status(201).json({ success: true, data: template });
  })
);

router.delete(
  '/templates/:id',
  requirePermission('onboarding:manage'),
  asyncHandler(async (req, res) => {
    const tpl = await prisma.checklistTemplate.update({
      where: { id: req.params.id },
      data: { ...softDeleteData(req.user.id), isActive: false, isDefault: false },
    });
    await recordAuditLog({
      req,
      action: 'TEMPLATE_ARCHIVED',
      entityType: 'ChecklistTemplate',
      entityId: tpl.id,
      summary: `Archived checklist template "${tpl.name}".`,
    });
    res.json({ success: true, message: 'Template archived', data: tpl });
  })
);

router.post(
  '/templates/:id/restore',
  requirePermission('onboarding:manage'),
  asyncHandler(async (req, res) => {
    const tpl = await prisma.checklistTemplate.update({
      where: { id: req.params.id },
      data: { ...restoreData(), isActive: true },
    });
    await recordAuditLog({
      req,
      action: 'TEMPLATE_RESTORED',
      entityType: 'ChecklistTemplate',
      entityId: tpl.id,
      summary: `Restored checklist template "${tpl.name}".`,
    });
    res.json({ success: true, message: 'Template restored', data: tpl });
  })
);

// Onboarding Plans (scoped: standard employees only see their own plan!)
router.get(
  '/plans',
  requireAnyPermission('onboarding:read_own', 'onboarding:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const canReadAll = hasPermission(req.user, 'onboarding:read');
    const where = {};
    if (!canReadAll) {
      if (!req.user.employeeId) {
        return res.json({ success: true, data: [], meta: buildPaginationMeta(0, page, limit) });
      }
      where.employeeId = req.user.employeeId;
    }
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.employeeId && canReadAll) where.employeeId = String(req.query.employeeId);

    const [plans, total] = await Promise.all([
      prisma.onboardingPlan.findMany({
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
          employmentCycle: { select: { id: true, cycleNumber: true, status: true, joinDate: true } },
          buddy: { select: { id: true, firstName: true, lastName: true } },
          template: { select: { id: true, name: true } },
          tasks: {
            orderBy: { sortOrder: 'asc' },
            include: {
              assignedTo: { select: { id: true, firstName: true, lastName: true } },
              completedBy: { select: { id: true, firstName: true, lastName: true } },
            },
          },
        },
      }),
      prisma.onboardingPlan.count({ where }),
    ]);

    const data = plans.map((p) => {
      const totalTasks = p.tasks.length;
      const done = p.tasks.filter((t) => t.status === 'COMPLETED' || t.status === 'SKIPPED').length;
      return {
        ...p,
        progress: {
          total: totalTasks,
          done,
          percent: totalTasks > 0 ? Math.round((done / totalTasks) * 100) : 0,
        },
      };
    });
    res.json({ success: true, data, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/plans',
  requirePermission('onboarding:manage'),
  validate({ body: createPlanSchema }),
  asyncHandler(async (req, res) => {
    const startDate = toUtcDateOnly(req.body.startDate);
    if (!startDate) throw AppError.badRequest('Invalid start date');
    const targetCompletionDate = req.body.targetCompletionDate
      ? toUtcDateOnly(req.body.targetCompletionDate)
      : addUtcDays(startDate, 14);

    let template = null;
    if (req.body.templateId) {
      template = await prisma.checklistTemplate.findUnique({
        where: { id: req.body.templateId },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    } else {
      template = await prisma.checklistTemplate.findFirst({
        where: { type: 'ONBOARDING', isDefault: true, isActive: true },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    }

    // Resolve role-based auto-assign map from ChecklistTemplateItem.ownerRole
    const emp = await prisma.employee.findUnique({ where: { id: req.body.employeeId } });
    if (!emp || emp.deletedAt) throw AppError.notFound('Employee not found');
    const activeExisting = await prisma.onboardingPlan.findFirst({
      where: { employeeId: emp.id, status: { in: ['NOT_STARTED', 'IN_PROGRESS'] } },
    });
    if (activeExisting) {
      throw AppError.conflict('This employee already has an active onboarding plan. Complete or cancel it first.');
    }

    const hrUser = await prisma.user.findFirst({
      where: { isActive: true, roles: { some: { role: { slug: 'hr-manager' } } }, employeeId: { not: null } },
      select: { employeeId: true },
    });
    const roleOwnerMap = {
      hr: hrUser?.employeeId || null,
      manager: emp?.managerId || null,
      employee: req.body.employeeId,
    };

    const plan = await prisma.$transaction(async (tx) => {
      const cycle = await ensureActiveEmploymentCycle(emp, tx);
      return tx.onboardingPlan.create({
        data: {
          employeeId: req.body.employeeId,
          employmentCycleId: cycle.id,
          templateId: template?.id || null,
          startDate,
          targetCompletionDate,
          buddyId: req.body.buddyId || null,
          notes: req.body.notes,
          status: 'IN_PROGRESS',
          tasks: template
            ? {
                create: template.items.map((item) => ({
                  title: item.title,
                  description: item.description,
                  category: item.category,
                  assignedToId: roleOwnerMap[String(item.ownerRole || '').toLowerCase()] || null,
                  dueDate: addUtcDays(startDate, item.dueOffsetDays),
                  isMandatory: item.isMandatory,
                  sortOrder: item.sortOrder,
                })),
              }
            : undefined,
        },
        include: {
          tasks: { orderBy: { sortOrder: 'asc' } },
          employee: true,
          employmentCycle: { select: { id: true, cycleNumber: true } },
        },
      });
    });

    await recordAuditLog({
      req,
      action: 'ONBOARDING_PLAN_CREATED',
      entityType: 'OnboardingPlan',
      entityId: plan.id,
      summary: `Started onboarding plan for ${plan.employee.firstName} ${plan.employee.lastName}.`,
    });

    if (plan.employee?.email) {
      queueEmail({
        toEmail: plan.employee.email,
        recipientName: plan.employee.firstName,
        templateKey: 'onboarding_started',
        idempotencyKey: `onb-start:${plan.id}`,
        data: { startDate: req.body.startDate },
      });
    }

    res.status(201).json({ success: true, data: plan });
  })
);

router.patch(
  '/tasks/:taskId',
  requirePermission('onboarding:manage'),
  validate({ body: updateTaskSchema }),
  asyncHandler(async (req, res) => {
    const task = await prisma.onboardingTask.update({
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
  '/plans/:id/complete',
  requirePermission('onboarding:manage'),
  asyncHandler(async (req, res) => {
    const plan = await prisma.onboardingPlan.findUnique({
      where: { id: req.params.id },
      include: { tasks: true, employee: true },
    });
    if (!plan) throw AppError.notFound('Onboarding plan not found');

    const incompleteMandatory = plan.tasks.filter(
      (t) => t.isMandatory && t.status !== 'COMPLETED' && t.status !== 'SKIPPED'
    );
    if (incompleteMandatory.length > 0) {
      throw AppError.badRequest(
        `Complete all mandatory tasks first (${incompleteMandatory.length} remaining).`
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const donePlan = await tx.onboardingPlan.update({
        where: { id: plan.id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      await tx.employee.update({
        where: { id: plan.employeeId },
        data: { status: 'ACTIVE', confirmationDate: toUtcDateOnly(new Date()) },
      });
      return donePlan;
    });

    await recordAuditLog({
      req,
      action: 'ONBOARDING_COMPLETED',
      entityType: 'OnboardingPlan',
      entityId: plan.id,
      summary: `Completed onboarding for ${plan.employee.firstName} ${plan.employee.lastName} and activated employee.`,
    });

    res.json({ success: true, data: updated });
  })
);

export default router;
