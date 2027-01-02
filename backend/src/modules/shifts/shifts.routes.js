import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { toUtcDateOnly } from '../../utils/dates.js';
import { resolveEmployeeShift } from '../../utils/policyHelper.js';
import { buildSoftDeleteWhere, restoreData, softDeleteData } from '../../utils/softDelete.js';
import { recordAuditLog } from '../../utils/audit.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const shiftSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(20),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format'),
  isOvernight: z.boolean().optional().default(false),
  breakMinutes: z.number().int().min(0).max(240).optional().default(60),
  gracePeriodMinutes: z.number().int().min(0).max(120).optional().default(15),
  lateAfterMinutes: z.number().int().min(0).max(120).optional().default(15),
  earlyExitGraceMinutes: z.number().int().min(0).max(120).optional().default(15),
  halfDayHours: z.number().min(1).max(12).optional().default(4),
  fullDayHours: z.number().min(1).max(16).optional().default(8),
  color: z.string().max(20).optional().default('#0f766e'),
  isDefault: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
  description: z.string().max(300).optional().nullable(),
});

const assignmentSchema = z.object({
  employeeId: z.string().uuid(),
  shiftId: z.string().uuid(),
  effectiveFrom: z.string().min(8),
  effectiveTo: z.string().optional().nullable(),
  customWeekendDays: z.array(z.number().int().min(0).max(6)).optional().default([]),
  notes: z.string().max(300).optional().nullable(),
});

router.get(
  '/',
  requirePermission('shifts:read'),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'shifts:manage');
    const shifts = await prisma.shift.findMany({
      where: buildSoftDeleteWhere(req.query, canManage),
      orderBy: [{ isDefault: 'desc' }, { startTime: 'asc' }],
      include: { _count: { select: { assignments: true } } },
    });
    res.json({ success: true, data: shifts });
  })
);

router.post(
  '/',
  requirePermission('shifts:manage'),
  validate({ body: shiftSchema }),
  asyncHandler(async (req, res) => {
    const shift = await prisma.$transaction(async (tx) => {
      if (req.body.isDefault) {
        await tx.shift.updateMany({ data: { isDefault: false } });
      }
      return tx.shift.create({
        data: { ...req.body, code: req.body.code.toUpperCase() },
      });
    });
    await recordAuditLog({
      req,
      action: 'SHIFT_CREATED',
      entityType: 'Shift',
      entityId: shift.id,
      summary: `Created shift "${shift.name}" (${shift.startTime}-${shift.endTime}).`,
    });
    res.status(201).json({ success: true, data: shift });
  })
);

router.patch(
  '/:id',
  requirePermission('shifts:manage'),
  validate({ body: shiftSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.code) data.code = data.code.toUpperCase();
    const shift = await prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.shift.updateMany({ where: { id: { not: req.params.id } }, data: { isDefault: false } });
      }
      return tx.shift.update({ where: { id: req.params.id }, data });
    });
    res.json({ success: true, data: shift });
  })
);

router.delete(
  '/:id',
  requirePermission('shifts:manage'),
  asyncHandler(async (req, res) => {
    const count = await prisma.shiftAssignment.count({
      where: {
        shiftId: req.params.id,
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
    });
    if (count > 0) {
      throw AppError.badRequest('Cannot archive shift with active roster assignments');
    }
    const shift = await prisma.shift.update({
      where: { id: req.params.id },
      data: { ...softDeleteData(req.user.id), isActive: false, isDefault: false },
    });
    await recordAuditLog({
      req,
      action: 'SHIFT_ARCHIVED',
      entityType: 'Shift',
      entityId: shift.id,
      summary: `Archived shift "${shift.name}" (${shift.code}).`,
    });
    res.json({ success: true, message: 'Shift archived', data: shift });
  })
);

router.post(
  '/:id/restore',
  requirePermission('shifts:manage'),
  asyncHandler(async (req, res) => {
    const shift = await prisma.shift.update({
      where: { id: req.params.id },
      data: { ...restoreData(), isActive: true },
    });
    await recordAuditLog({
      req,
      action: 'SHIFT_RESTORED',
      entityType: 'Shift',
      entityId: shift.id,
      summary: `Restored shift "${shift.name}" (${shift.code}).`,
    });
    res.json({ success: true, message: 'Shift restored', data: shift });
  })
);

router.get(
  '/assignments',
  requirePermission('shifts:read'),
  asyncHandler(async (req, res) => {
    const where = {};
    if (req.query.employeeId) where.employeeId = String(req.query.employeeId);
    if (req.query.shiftId) where.shiftId = String(req.query.shiftId);

    const assignments = await prisma.shiftAssignment.findMany({
      where,
      orderBy: [{ effectiveFrom: 'desc' }],
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
            department: { select: { name: true } },
          },
        },
        shift: true,
      },
    });
    res.json({ success: true, data: assignments });
  })
);

router.post(
  '/assignments',
  requirePermission('shifts:manage'),
  validate({ body: assignmentSchema }),
  asyncHandler(async (req, res) => {
    const effectiveFrom = toUtcDateOnly(req.body.effectiveFrom);
    const effectiveTo = req.body.effectiveTo ? toUtcDateOnly(req.body.effectiveTo) : null;
    if (!effectiveFrom) throw AppError.badRequest('Invalid effectiveFrom date');
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw AppError.badRequest('effectiveTo cannot precede effectiveFrom');
    }

    const customWeekendDays = [...new Set(req.body.customWeekendDays || [])].sort((a, b) => a - b);

    const assignment = await prisma.shiftAssignment.create({
      data: {
        employeeId: req.body.employeeId,
        shiftId: req.body.shiftId,
        effectiveFrom,
        effectiveTo,
        customWeekendDays,
        notes: req.body.notes,
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        shift: true,
      },
    });

    await recordAuditLog({
      req,
      action: 'SHIFT_ASSIGNED',
      entityType: 'ShiftAssignment',
      entityId: assignment.id,
      summary: `Assigned shift "${assignment.shift.name}" to ${assignment.employee.firstName} ${assignment.employee.lastName}.`,
    });

    res.status(201).json({ success: true, data: assignment });
  })
);

router.delete(
  '/assignments/:id',
  requirePermission('shifts:manage'),
  asyncHandler(async (req, res) => {
    await prisma.shiftAssignment.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: 'Shift assignment removed' });
  })
);

router.get(
  '/resolve',
  requirePermission('shifts:read'),
  asyncHandler(async (req, res) => {
    const employeeId = req.query.employeeId ? String(req.query.employeeId) : req.user.employeeId;
    if (!employeeId) throw AppError.badRequest('employeeId is required');
    const date = req.query.date ? String(req.query.date) : new Date().toISOString();
    const resolved = await resolveEmployeeShift(employeeId, date);
    res.json({ success: true, data: resolved });
  })
);

export default router;
