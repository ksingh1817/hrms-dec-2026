import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { computePayrollPeriod, toUtcDateOnly } from '../../utils/dates.js';
import { getActivePolicy } from '../../utils/policyHelper.js';
import { recordAuditLog } from '../../utils/audit.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const policyBodySchema = z.object({
  name: z.string().min(2).max(120).optional(),
  companyName: z.string().min(2).max(120).optional(),
  isDefault: z.boolean().optional(),
  timezone: z.string().min(1).max(60).optional(),
  currency: z.string().min(3).max(5).optional(),
  weekendDays: z.array(z.number().int().min(0).max(6)).min(1).max(6).optional(),
  workHoursPerDay: z.number().min(1).max(24).optional(),
  halfDayHours: z.number().min(0.5).max(12).optional(),
  defaultGraceMinutes: z.number().int().min(0).max(180).optional(),
  lateMarkThresholdMinutes: z.number().int().min(0).max(240).optional(),
  earlyExitThresholdMinutes: z.number().int().min(0).max(240).optional(),
  overtimeEnabled: z.boolean().optional(),
  overtimeMinMinutes: z.number().int().min(0).max(240).optional(),
  overtimeRateMultiplier: z.number().min(1).max(5).optional(),
  overtimeWeekendMultiplier: z.number().min(1).max(5).optional(),
  overtimeRequireHrApproval: z.boolean().optional(),
  leaveYearStartMonth: z.number().int().min(1).max(12).optional(),
  allowOverdrawnLeaves: z.boolean().optional(),
  maxOverdrawnDays: z.number().min(0).max(60).optional(),
  autoCarryForward: z.boolean().optional(),
  attendanceRegularizationDays: z.number().int().min(1).max(90).optional(),
  payrollCutoffDay: z.number().int().min(1).max(28).optional(),
  payrollPayDay: z.number().int().min(1).max(28).optional(),
  description: z.string().max(500).optional().nullable(),
});

const holidaySchema = z.object({
  policyId: z.string().uuid().optional(),
  name: z.string().min(2).max(120),
  date: z.string().min(8),
  isOptional: z.boolean().optional().default(false),
  isRecurring: z.boolean().optional().default(false),
  description: z.string().max(300).optional().nullable(),
});

router.get(
  '/active',
  requirePermission('policies:read'),
  asyncHandler(async (_req, res) => {
    const policy = await getActivePolicy();
    if (!policy) throw AppError.notFound('No active company policy configured');
    res.json({ success: true, data: policy });
  })
);

router.get(
  '/payroll-window',
  requirePermission('policies:read'),
  asyncHandler(async (req, res) => {
    const now = new Date();
    const month = Number(req.query.month || now.getUTCMonth() + 1);
    const year = Number(req.query.year || now.getUTCFullYear());
    const policy = await getActivePolicy();
    res.json({
      success: true,
      data: computePayrollPeriod(month, year, policy),
    });
  })
);

router.get(
  '/holidays/optional',
  requirePermission('policies:read'),
  asyncHandler(async (req, res) => {
    const year = Number(req.query.year || new Date().getUTCFullYear());
    const policy = await getActivePolicy();
    const optionalHolidays = await prisma.publicHoliday.findMany({
      where: {
        isOptional: true,
        ...(policy ? { policyId: policy.id } : {}),
        date: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) },
      },
      orderBy: { date: 'asc' },
    });
    const selections = req.user.employeeId
      ? await prisma.optionalHolidaySelection.findMany({
          where: { employeeId: req.user.employeeId, year },
          select: { holidayId: true, createdAt: true },
        })
      : [];
    const selectedSet = new Set(selections.map((s) => s.holidayId));
    res.json({
      success: true,
      data: optionalHolidays.map((h) => ({
        ...h,
        optedIn: selectedSet.has(h.id),
      })),
    });
  })
);

router.post(
  '/holidays/:id/opt-in',
  requirePermission('policies:read'),
  asyncHandler(async (req, res) => {
    if (!req.user.employeeId) {
      throw AppError.badRequest('No employee profile linked to this account');
    }
    const holiday = await prisma.publicHoliday.findUnique({ where: { id: req.params.id } });
    if (!holiday || !holiday.isOptional) {
      throw AppError.notFound('Optional holiday not found');
    }
    const year = holiday.date.getUTCFullYear();
    const selection = await prisma.optionalHolidaySelection.upsert({
      where: {
        employeeId_holidayId_year: { employeeId: req.user.employeeId, holidayId: holiday.id, year },
      },
      update: {},
      create: { employeeId: req.user.employeeId, holidayId: holiday.id, year },
    });
    await recordAuditLog({
      req,
      action: 'OPTIONAL_HOLIDAY_OPT_IN',
      entityType: 'OptionalHolidaySelection',
      entityId: selection.id,
      summary: `Opted into optional holiday "${holiday.name}" (${year}).`,
    });
    res.status(201).json({ success: true, data: selection });
  })
);

router.delete(
  '/holidays/:id/opt-in',
  requirePermission('policies:read'),
  asyncHandler(async (req, res) => {
    if (!req.user.employeeId) {
      throw AppError.badRequest('No employee profile linked to this account');
    }
    const holiday = await prisma.publicHoliday.findUnique({ where: { id: req.params.id } });
    if (!holiday) throw AppError.notFound('Optional holiday not found');
    const year = holiday.date.getUTCFullYear();
    await prisma.optionalHolidaySelection.deleteMany({
      where: { employeeId: req.user.employeeId, holidayId: holiday.id, year },
    });
    await recordAuditLog({
      req,
      action: 'OPTIONAL_HOLIDAY_OPT_OUT',
      entityType: 'OptionalHolidaySelection',
      entityId: holiday.id,
      summary: `Opted out of optional holiday "${holiday.name}" (${year}).`,
    });
    res.json({ success: true, message: 'Optional holiday selection removed' });
  })
);

router.get(
  '/',
  requirePermission('policies:read'),
  asyncHandler(async (_req, res) => {
    const policies = await prisma.companyPolicy.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      include: { holidays: { orderBy: { date: 'asc' } } },
    });
    res.json({ success: true, data: policies });
  })
);

router.post(
  '/',
  requirePermission('policies:manage'),
  validate({ body: policyBodySchema.extend({ name: z.string().min(2).max(120) }) }),
  asyncHandler(async (req, res) => {
    const payload = { ...req.body };
    if (payload.weekendDays) {
      payload.weekendDays = [...new Set(payload.weekendDays)].sort((a, b) => a - b);
    }

    const policy = await prisma.$transaction(async (tx) => {
      if (payload.isDefault) {
        await tx.companyPolicy.updateMany({ data: { isDefault: false } });
      }
      return tx.companyPolicy.create({ data: payload, include: { holidays: true } });
    });

    await recordAuditLog({
      req,
      action: 'POLICY_CREATED',
      entityType: 'CompanyPolicy',
      entityId: policy.id,
      summary: `Created company policy "${policy.name}".`,
    });

    res.status(201).json({ success: true, data: policy });
  })
);

router.patch(
  '/:id',
  requirePermission('policies:manage'),
  validate({ body: policyBodySchema }),
  asyncHandler(async (req, res) => {
    const existing = await prisma.companyPolicy.findUnique({ where: { id: req.params.id } });
    if (!existing) throw AppError.notFound('Company policy not found');

    const payload = { ...req.body };
    if (payload.weekendDays) {
      payload.weekendDays = [...new Set(payload.weekendDays)].sort((a, b) => a - b);
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (payload.isDefault === true) {
        await tx.companyPolicy.updateMany({
          where: { id: { not: existing.id } },
          data: { isDefault: false },
        });
      }
      return tx.companyPolicy.update({
        where: { id: existing.id },
        data: payload,
        include: { holidays: { orderBy: { date: 'asc' } } },
      });
    });

    await recordAuditLog({
      req,
      action: 'POLICY_UPDATED',
      entityType: 'CompanyPolicy',
      entityId: updated.id,
      summary: `Updated dynamic policy "${updated.name}" (weekends: [${updated.weekendDays.join(',')}], overdraw: ${updated.allowOverdrawnLeaves ? `max ${updated.maxOverdrawnDays}d` : 'off'}).`,
      metadata: payload,
    });

    res.json({ success: true, data: updated });
  })
);

// Public Holidays
router.get(
  '/holidays',
  requirePermission('policies:read'),
  asyncHandler(async (req, res) => {
    const year = req.query.year ? Number(req.query.year) : null;
    const where = {};
    if (req.query.policyId) where.policyId = String(req.query.policyId);
    if (year) {
      where.date = {
        gte: new Date(Date.UTC(year, 0, 1)),
        lte: new Date(Date.UTC(year, 11, 31)),
      };
    }

    const holidays = await prisma.publicHoliday.findMany({
      where,
      orderBy: { date: 'asc' },
      include: { policy: { select: { id: true, name: true } } },
    });
    res.json({ success: true, data: holidays });
  })
);

router.post(
  '/holidays',
  requirePermission('policies:manage'),
  validate({ body: holidaySchema }),
  asyncHandler(async (req, res) => {
    const active = req.body.policyId
      ? { id: req.body.policyId }
      : await getActivePolicy();
    if (!active) throw AppError.badRequest('Create a company policy first');

    const date = toUtcDateOnly(req.body.date);
    if (!date) throw AppError.badRequest('Invalid holiday date');

    const holiday = await prisma.publicHoliday.create({
      data: {
        policyId: active.id,
        name: req.body.name,
        date,
        isOptional: req.body.isOptional,
        isRecurring: req.body.isRecurring,
        description: req.body.description,
      },
    });

    await recordAuditLog({
      req,
      action: 'HOLIDAY_CREATED',
      entityType: 'PublicHoliday',
      entityId: holiday.id,
      summary: `Added public holiday "${holiday.name}" on ${req.body.date}.`,
    });

    res.status(201).json({ success: true, data: holiday });
  })
);

router.patch(
  '/holidays/:id',
  requirePermission('policies:manage'),
  validate({ body: holidaySchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.date) {
      const parsed = toUtcDateOnly(data.date);
      if (!parsed) throw AppError.badRequest('Invalid date');
      data.date = parsed;
    }
    const holiday = await prisma.publicHoliday.update({
      where: { id: req.params.id },
      data,
    });
    res.json({ success: true, data: holiday });
  })
);

router.delete(
  '/holidays/:id',
  requirePermission('policies:manage'),
  asyncHandler(async (req, res) => {
    const holiday = await prisma.publicHoliday.delete({ where: { id: req.params.id } });
    await recordAuditLog({
      req,
      action: 'HOLIDAY_DELETED',
      entityType: 'PublicHoliday',
      entityId: holiday.id,
      summary: `Deleted public holiday "${holiday.name}".`,
    });
    res.json({ success: true, message: 'Holiday deleted' });
  })
);

export default router;
