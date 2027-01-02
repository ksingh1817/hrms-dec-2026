import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { formatIsoDate, getMonthRangeUtc, isPublicHoliday, isWeekendDay, toUtcDateOnly } from '../../utils/dates.js';
import { getActivePolicy, getEmployeeEffectiveHolidays, resolveEmployeeShift } from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { assertNotSelfAction, getAccessibleEmployeeIds, nextOvertimeRequestNumber } from '../../utils/scoping.js';
import { recordAuditLog } from '../../utils/audit.js';
import { queueEmail } from '../../services/emailService.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const createOvertimeSchema = z.object({
  employeeId: z.string().uuid().optional(),
  date: z.string().min(8),
  overtimeMinutes: z.number().int().min(15).max(960),
  category: z.enum(['REGULAR', 'WEEKEND', 'HOLIDAY']).optional(),
  reason: z.string().min(3).max(500),
});

const reviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  approvedMinutes: z.number().int().min(1).max(960).optional(),
  comment: z.string().max(400).optional().nullable(),
});

const hrReviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  approvedMinutes: z.number().int().min(1).max(960).optional(),
  comment: z.string().max(400).optional().nullable(),
  isExceptionOverride: z.boolean().optional().default(false),
});

router.get(
  '/requests',
  requireAnyPermission('attendance:read_own', 'attendance:read_team', 'attendance:read_all', 'payroll:read_all'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const hasPayrollRead = hasPermission(req.user, 'payroll:read_all');
    const accessibleIds = hasPayrollRead
      ? null
      : await getAccessibleEmployeeIds(req.user, 'attendance:read_all', 'attendance:read_team');

    const where = {};
    if (req.query.scope === 'me') {
      if (!req.user.employeeId) {
        return res.json({
          success: true,
          data: [],
          summary: { pendingMinutes: 0, approvedMinutes: 0, rejectedMinutes: 0 },
          meta: buildPaginationMeta(0, page, limit),
        });
      }
      where.employeeId = req.user.employeeId;
    } else if (accessibleIds !== null) {
      if (req.query.employeeId) {
        const reqId = String(req.query.employeeId);
        if (!accessibleIds.includes(reqId)) throw AppError.forbidden('You can only view overtime for your team');
        where.employeeId = reqId;
      } else {
        where.employeeId = { in: accessibleIds };
      }
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }

    if (req.query.status) where.status = String(req.query.status);
    if (req.query.category) where.category = String(req.query.category);
    if (req.query.year && req.query.month) {
      const { periodStart, periodEnd } = getMonthRangeUtc(Number(req.query.year), Number(req.query.month));
      where.date = { gte: periodStart, lte: periodEnd };
    }

    const [requests, total, summaryRows] = await Promise.all([
      prisma.overtimeRequest.findMany({
        where,
        skip,
        take,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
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
          managerReviewedBy: { select: { firstName: true, lastName: true } },
          hrReviewedBy: { select: { firstName: true, lastName: true } },
          attendanceRecord: { select: { clockIn: true, clockOut: true, effectiveMinutes: true, status: true } },
        },
      }),
      prisma.overtimeRequest.count({ where }),
      prisma.overtimeRequest.findMany({
        where,
        select: { status: true, overtimeMinutes: true, approvedMinutes: true },
      }),
    ]);

    const summary = summaryRows.reduce(
      (acc, r) => {
        if (r.status === 'PENDING' || r.status === 'MANAGER_APPROVED') acc.pendingMinutes += r.overtimeMinutes;
        else if (r.status === 'APPROVED') acc.approvedMinutes += r.approvedMinutes || r.overtimeMinutes;
        else if (r.status === 'REJECTED') acc.rejectedMinutes += r.overtimeMinutes;
        return acc;
      },
      { pendingMinutes: 0, approvedMinutes: 0, rejectedMinutes: 0 }
    );

    res.json({ success: true, data: requests, summary, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/requests',
  requireAnyPermission('attendance:clock', 'attendance:manage'),
  validate({ body: createOvertimeSchema }),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'attendance:manage');
    const employeeId = canManage && req.body.employeeId ? req.body.employeeId : req.user.employeeId;
    if (!employeeId) throw AppError.badRequest('No employee profile linked to this account');

    const date = toUtcDateOnly(req.body.date);
    if (!date) throw AppError.badRequest('Invalid overtime date');

    const [employee, policy, shiftInfo, attendance] = await Promise.all([
      prisma.employee.findUnique({
        where: { id: employeeId },
        include: { manager: { select: { firstName: true, lastName: true, email: true } } },
      }),
      getActivePolicy(),
      resolveEmployeeShift(employeeId, date),
      prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId, date } } }),
    ]);
    if (!employee || employee.deletedAt) throw AppError.notFound('Employee not found');

    const effectiveHolidays = await getEmployeeEffectiveHolidays(employeeId, policy, date.getUTCFullYear());
    const weekendDays = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];
    const autoCategory = isPublicHoliday(date, effectiveHolidays)
      ? 'HOLIDAY'
      : isWeekendDay(date, weekendDays)
        ? 'WEEKEND'
        : 'REGULAR';
    const category = req.body.category || autoCategory;
    const rateMultiplier =
      category === 'REGULAR'
        ? Number(policy?.overtimeRateMultiplier ?? 1.5)
        : Number(policy?.overtimeWeekendMultiplier ?? policy?.overtimeRateMultiplier ?? 2.0);

    const existing = await prisma.overtimeRequest.findUnique({ where: { employeeId_date: { employeeId, date } } });
    if (existing && ['APPROVED', 'MANAGER_APPROVED'].includes(existing.status)) {
      throw AppError.conflict(`Overtime for ${formatIsoDate(date)} is already ${existing.status}.`);
    }

    const request = await prisma.$transaction(async (tx) => {
      if (existing) {
        return tx.overtimeRequest.update({
          where: { id: existing.id },
          data: {
            category,
            attendanceRecordId: attendance?.id || existing.attendanceRecordId,
            overtimeMinutes: req.body.overtimeMinutes,
            rateMultiplier,
            reason: req.body.reason,
            status: 'PENDING',
            requiresHrApproval: Boolean(policy?.overtimeRequireHrApproval),
          },
          include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
        });
      }
      const requestNumber = await nextOvertimeRequestNumber(date.getUTCFullYear(), tx);
      return tx.overtimeRequest.create({
        data: {
          requestNumber,
          employeeId,
          attendanceRecordId: attendance?.id || null,
          date,
          category,
          regularMinutes: Math.max(0, (attendance?.effectiveMinutes || 0) - req.body.overtimeMinutes),
          overtimeMinutes: req.body.overtimeMinutes,
          rateMultiplier,
          reason: req.body.reason,
          status: 'PENDING',
          requiresHrApproval: Boolean(policy?.overtimeRequireHrApproval),
        },
        include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
      });
    });

    await recordAuditLog({
      req,
      action: 'OVERTIME_REQUESTED',
      entityType: 'OvertimeRequest',
      entityId: request.id,
      summary: `${employee.firstName} ${employee.lastName} requested ${request.overtimeMinutes}m ${category} overtime on ${formatIsoDate(date)}.`,
    });

    if (employee.manager?.email) {
      queueEmail({
        toEmail: employee.manager.email,
        recipientName: employee.manager.firstName,
        templateKey: 'overtime_requested',
        idempotencyKey: `ot-req:${request.id}`,
        data: {
          employeeName: `${employee.firstName} ${employee.lastName}`,
          requestNumber: request.requestNumber,
          overtimeMinutes: request.overtimeMinutes,
          category: request.category,
          date: formatIsoDate(date),
        },
      });
    }

    res.status(201).json({ success: true, data: request });
  })
);

router.post(
  '/requests/:id/review',
  requireAnyPermission('attendance:manage', 'leaves:approve'),
  validate({ body: reviewSchema }),
  asyncHandler(async (req, res) => {
    const ot = await prisma.overtimeRequest.findUnique({
      where: { id: req.params.id },
      include: { employee: { select: { firstName: true, lastName: true, email: true } } },
    });
    if (!ot) throw AppError.notFound('Overtime request not found');
    assertNotSelfAction(req.user, ot.employeeId, 'review');

    const accessibleIds = await getAccessibleEmployeeIds(req.user, 'attendance:read_all', 'attendance:read_team');
    if (accessibleIds !== null && !accessibleIds.includes(ot.employeeId)) {
      throw AppError.forbidden('You can only review overtime requests for your team');
    }
    if (ot.status !== 'PENDING') {
      throw AppError.badRequest(`Cannot manager-review request in status ${ot.status}`);
    }

    const canFinalizeHr = hasPermission(req.user, 'payroll:manage') || hasPermission(req.user, 'policies:manage');
    let nextStatus = 'REJECTED';
    let approvedMinutes = 0;

    if (req.body.action === 'APPROVE') {
      approvedMinutes = req.body.approvedMinutes ?? ot.overtimeMinutes;
      nextStatus = ot.requiresHrApproval && !canFinalizeHr ? 'MANAGER_APPROVED' : 'APPROVED';
    }

    const updated = await prisma.overtimeRequest.update({
      where: { id: ot.id },
      data: {
        status: nextStatus,
        approvedMinutes: nextStatus === 'APPROVED' || nextStatus === 'MANAGER_APPROVED' ? approvedMinutes : 0,
        managerReviewedById: req.user.employeeId || null,
        managerReviewedAt: new Date(),
        managerComment: req.body.comment || null,
        ...(nextStatus === 'APPROVED' && canFinalizeHr
          ? { hrReviewedById: req.user.employeeId || null, hrReviewedAt: new Date(), hrComment: req.body.comment || null }
          : {}),
      },
    });

    await recordAuditLog({
      req,
      action: `OVERTIME_${nextStatus}`,
      entityType: 'OvertimeRequest',
      entityId: ot.id,
      summary: `${nextStatus} overtime ${ot.requestNumber} (${approvedMinutes}m) for ${ot.employee.firstName} ${ot.employee.lastName}.`,
    });

    if (ot.employee.email) {
      queueEmail({
        toEmail: ot.employee.email,
        recipientName: ot.employee.firstName,
        templateKey: 'overtime_decision',
        idempotencyKey: `ot-dec:${ot.id}:${nextStatus}`,
        data: {
          requestNumber: ot.requestNumber,
          status: nextStatus,
          date: formatIsoDate(ot.date),
          approvedMinutes: updated.approvedMinutes,
          comment: req.body.comment || '',
        },
      });
    }

    res.json({ success: true, data: updated });
  })
);

router.post(
  '/requests/:id/hr-review',
  requireAnyPermission('payroll:manage', 'policies:manage'),
  validate({ body: hrReviewSchema }),
  asyncHandler(async (req, res) => {
    const ot = await prisma.overtimeRequest.findUnique({
      where: { id: req.params.id },
      include: { employee: { select: { firstName: true, lastName: true, email: true } } },
    });
    if (!ot) throw AppError.notFound('Overtime request not found');
    assertNotSelfAction(req.user, ot.employeeId, 'approve');

    const allowedStatuses = req.body.isExceptionOverride
      ? ['PENDING', 'MANAGER_APPROVED', 'REJECTED']
      : ['PENDING', 'MANAGER_APPROVED'];
    if (!allowedStatuses.includes(ot.status)) {
      throw AppError.badRequest(`Cannot HR-review request in status ${ot.status}`);
    }

    const nextStatus = req.body.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const approvedMinutes = nextStatus === 'APPROVED' ? (req.body.approvedMinutes ?? (ot.approvedMinutes || ot.overtimeMinutes)) : 0;

    const updated = await prisma.overtimeRequest.update({
      where: { id: ot.id },
      data: {
        status: nextStatus,
        approvedMinutes,
        isExceptionOverride: Boolean(req.body.isExceptionOverride),
        hrReviewedById: req.user.employeeId || null,
        hrReviewedAt: new Date(),
        hrComment: req.body.comment || null,
      },
    });

    await recordAuditLog({
      req,
      action: req.body.isExceptionOverride ? `OVERTIME_EXCEPTION_${nextStatus}` : `OVERTIME_HR_${nextStatus}`,
      entityType: 'OvertimeRequest',
      entityId: ot.id,
      summary: `HR ${nextStatus} overtime ${ot.requestNumber} (${approvedMinutes}m${req.body.isExceptionOverride ? ', exception override' : ''}).`,
    });

    if (ot.employee.email) {
      queueEmail({
        toEmail: ot.employee.email,
        recipientName: ot.employee.firstName,
        templateKey: 'overtime_decision',
        idempotencyKey: `ot-hr:${ot.id}:${nextStatus}:${Date.now()}`,
        data: {
          requestNumber: ot.requestNumber,
          status: nextStatus,
          date: formatIsoDate(ot.date),
          approvedMinutes: updated.approvedMinutes,
          comment: req.body.comment || '',
        },
      });
    }

    res.json({ success: true, data: updated });
  })
);

router.post(
  '/requests/:id/cancel',
  requireAnyPermission('attendance:clock', 'attendance:manage'),
  asyncHandler(async (req, res) => {
    const ot = await prisma.overtimeRequest.findUnique({ where: { id: req.params.id } });
    if (!ot) throw AppError.notFound('Overtime request not found');
    const isOwner = ot.employeeId === req.user.employeeId;
    if (!isOwner && !hasPermission(req.user, 'attendance:manage')) {
      throw AppError.forbidden('You can only cancel your own overtime requests');
    }
    if (!['PENDING', 'MANAGER_APPROVED'].includes(ot.status)) {
      throw AppError.badRequest(`Cannot cancel request in status ${ot.status}`);
    }
    const updated = await prisma.overtimeRequest.update({
      where: { id: ot.id },
      data: { status: 'CANCELLED' },
    });
    res.json({ success: true, data: updated });
  })
);

export default router;
