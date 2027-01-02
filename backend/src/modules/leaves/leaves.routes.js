import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import {
  calculateClippedWorkingDays,
  calculateWorkingDays,
  eachUtcDate,
  formatIsoDate,
  getLeaveYearForDate,
  getLeaveYearRange,
  isPublicHoliday,
  isWeekendDay,
  isValidHttpUrl,
  round2,
  toDateOnlyInTimezone,
  toUtcDateOnly,
} from '../../utils/dates.js';
import {
  canTransitionLeaveStatus,
  computeLeaveBalance,
  evaluateLeaveApplication,
} from '../../utils/domainLogic.js';
import {
  ensureLeaveQuota,
  getActivePolicy,
  getEmployeeEffectiveHolidays,
  resolveEmployeeShift,
} from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import {
  assertNotSelfAction,
  getAccessibleEmployeeIds,
  nextLeaveRequestNumber,
} from '../../utils/scoping.js';
import { recordAuditLog } from '../../utils/audit.js';
import { queueEmail } from '../../services/emailService.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const leaveTypeSchema = z.object({
  name: z.string().min(2).max(80),
  code: z.string().min(2).max(20),
  description: z.string().max(300).optional().nullable(),
  isPaid: z.boolean().optional().default(true),
  defaultAnnualQuota: z.number().min(0).max(365).optional().default(12),
  maxCarryForward: z.number().min(0).max(60).optional().default(0),
  allowOverdraw: z.boolean().optional().default(false),
  maxOverdrawDays: z.number().min(0).max(90).optional().default(0),
  allowHalfDay: z.boolean().optional().default(true),
  minNoticeDays: z.number().int().min(0).max(90).optional().default(0),
  maxConsecutiveDays: z.number().int().min(1).max(365).optional().nullable(),
  requiresAttachment: z.boolean().optional().default(false),
  color: z.string().max(20).optional().default('#2563eb'),
  isActive: z.boolean().optional().default(true),
});

const quotaAdjustSchema = z.object({
  allocatedDays: z.number().min(0).max(365).optional(),
  carriedForwardDays: z.number().min(0).max(365).optional(),
  adjustmentDays: z.number().min(-365).max(365).optional(),
  notes: z.string().max(300).optional().nullable(),
});

const bulkInitSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  carryForwardFromYear: z.number().int().min(2019).max(2099).optional().nullable(),
});

const previewLeaveSchema = z.object({
  employeeId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid(),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  isHalfDay: z.boolean().optional().default(false),
});

const applyLeaveSchema = z.object({
  employeeId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid(),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  isHalfDay: z.boolean().optional().default(false),
  halfDaySession: z.enum(['FIRST_HALF', 'SECOND_HALF']).optional().nullable(),
  reason: z.string().min(3).max(600),
  attachmentUrl: z
    .string()
    .max(500)
    .refine((v) => isValidHttpUrl(v), 'Attachment URL must start with http:// or https://')
    .optional()
    .nullable(),
});

const reviewSchema = z.object({
  reviewComment: z.string().max(400).optional().nullable(),
});

const cancelSchema = z.object({
  cancelReason: z.string().max(400).optional().nullable(),
});

async function recomputeQuotaTotals(tx, employeeId, leaveTypeId, year, policyOverride = null) {
  const [leaveType, policy] = await Promise.all([
    tx.leaveType.findUnique({ where: { id: leaveTypeId } }),
    policyOverride ? Promise.resolve(policyOverride) : getActivePolicy(),
  ]);
  const quota = await ensureLeaveQuota(employeeId, leaveType, year, tx);

  const { start: yearStart, end: yearEnd } = getLeaveYearRange(year, policy?.leaveYearStartMonth || 1);
  const [shiftInfo, holidays] = await Promise.all([
    resolveEmployeeShift(employeeId, yearStart),
    getEmployeeEffectiveHolidays(employeeId, policy),
  ]);
  const weekendDays = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];

  const overlapping = await tx.leaveRequest.findMany({
    where: {
      employeeId,
      leaveTypeId,
      status: { in: ['APPROVED', 'PENDING'] },
      startDate: { lte: yearEnd },
      endDate: { gte: yearStart },
    },
    select: { startDate: true, endDate: true, status: true, isHalfDay: true },
  });

  let usedDays = 0;
  let pendingDays = 0;
  for (const lr of overlapping) {
    const clipped = calculateClippedWorkingDays({
      startDate: lr.startDate,
      endDate: lr.endDate,
      windowStart: yearStart,
      windowEnd: yearEnd,
      weekendDays,
      holidays,
      isHalfDay: lr.isHalfDay,
    });
    if (lr.status === 'APPROVED') usedDays += clipped;
    else if (lr.status === 'PENDING') pendingDays += clipped;
  }

  usedDays = round2(usedDays);
  pendingDays = round2(pendingDays);
  const totalEntitled = round2(
    Number(quota.allocatedDays) + Number(quota.carriedForwardDays) + Number(quota.adjustmentDays)
  );
  const overdrawnDays = leaveType.isPaid
    ? round2(Math.max(0, usedDays - totalEntitled))
    : usedDays;

  return tx.leaveQuota.update({
    where: { id: quota.id },
    data: { usedDays, pendingDays, overdrawnDays },
  });
}

async function syncLeaveAttendance(tx, lr, policy, shiftInfo, holidaysOverride = null) {
  const effectiveWeekends = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];
  const holidays = holidaysOverride || (await getEmployeeEffectiveHolidays(lr.employeeId, policy));
  for (const d of eachUtcDate(lr.startDate, lr.endDate)) {
    if (isWeekendDay(d, effectiveWeekends) || isPublicHoliday(d, holidays)) continue;
    await tx.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId: lr.employeeId, date: d } },
      update: {
        status: lr.isHalfDay ? 'HALF_DAY' : 'ON_LEAVE',
        notes: `${lr.leaveType.name} (${lr.requestNumber})`,
      },
      create: {
        employeeId: lr.employeeId,
        shiftId: shiftInfo.shift?.id || null,
        date: d,
        status: lr.isHalfDay ? 'HALF_DAY' : 'ON_LEAVE',
        source: 'SYSTEM',
        notes: `${lr.leaveType.name} (${lr.requestNumber})`,
      },
    });
  }
}

async function revertLeaveAttendance(tx, lr) {
  await tx.attendanceRecord.deleteMany({
    where: {
      employeeId: lr.employeeId,
      date: { gte: lr.startDate, lte: lr.endDate },
      source: 'SYSTEM',
      status: { in: ['ON_LEAVE', 'HALF_DAY'] },
      notes: { contains: lr.requestNumber },
    },
  });
}

// Leave Types
router.get(
  '/types',
  requireAnyPermission('leaves:read_own', 'leaves:read_all', 'leaves:manage_quotas'),
  asyncHandler(async (_req, res) => {
    const types = await prisma.leaveType.findMany({
      orderBy: [{ isPaid: 'desc' }, { name: 'asc' }],
    });
    res.json({ success: true, data: types });
  })
);

router.post(
  '/types',
  requirePermission('leaves:manage_quotas'),
  validate({ body: leaveTypeSchema }),
  asyncHandler(async (req, res) => {
    const type = await prisma.leaveType.create({
      data: { ...req.body, code: req.body.code.toUpperCase() },
    });
    await recordAuditLog({
      req,
      action: 'LEAVE_TYPE_CREATED',
      entityType: 'LeaveType',
      entityId: type.id,
      summary: `Created leave type "${type.name}" (quota: ${type.defaultAnnualQuota}d, overdraw: ${type.allowOverdraw ? `max ${type.maxOverdrawDays}d` : 'off'}).`,
    });
    res.status(201).json({ success: true, data: type });
  })
);

router.patch(
  '/types/:id',
  requirePermission('leaves:manage_quotas'),
  validate({ body: leaveTypeSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.code) data.code = data.code.toUpperCase();
    const type = await prisma.leaveType.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: type });
  })
);

// Balances (own or any employee)
router.get(
  '/balances',
  requireAnyPermission('leaves:read_own', 'leaves:read_all'),
  asyncHandler(async (req, res) => {
    const canReadAll = hasPermission(req.user, 'leaves:read_all');
    const targetEmployeeId =
      canReadAll && req.query.employeeId ? String(req.query.employeeId) : req.user.employeeId;

    const [policy, leaveTypes] = await Promise.all([
      getActivePolicy(),
      prisma.leaveType.findMany({ where: { isActive: true }, orderBy: [{ isPaid: 'desc' }, { name: 'asc' }] }),
    ]);
    const leaveYearStartMonth = policy?.leaveYearStartMonth || 1;
    const year = req.query.year
      ? Number(req.query.year)
      : getLeaveYearForDate(new Date(), leaveYearStartMonth);

    if (!targetEmployeeId) return res.json({ success: true, data: { year, balances: [], policy: null } });

    const balances = [];
    for (const lt of leaveTypes) {
      const quota = await ensureLeaveQuota(targetEmployeeId, lt, year);
      const computed = computeLeaveBalance(quota, lt, policy);
      balances.push({
        quotaId: quota.id,
        year,
        leaveType: lt,
        notes: quota.notes,
        ...computed,
      });
    }

    res.json({
      success: true,
      data: {
        year,
        employeeId: targetEmployeeId,
        policy: policy
          ? {
              allowOverdrawnLeaves: policy.allowOverdrawnLeaves,
              maxOverdrawnDays: policy.maxOverdrawnDays,
              weekendDays: policy.weekendDays,
              leaveYearStartMonth,
            }
          : null,
        balances,
      },
    });
  })
);

// Organization Quotas list & management
router.get(
  '/quotas',
  requirePermission('leaves:read_all'),
  asyncHandler(async (req, res) => {
    const policy = await getActivePolicy();
    const year = req.query.year
      ? Number(req.query.year)
      : getLeaveYearForDate(new Date(), policy?.leaveYearStartMonth || 1);
    const where = { year };
    if (req.query.employeeId) where.employeeId = String(req.query.employeeId);
    if (req.query.leaveTypeId) where.leaveTypeId = String(req.query.leaveTypeId);

    const quotas = await prisma.leaveQuota.findMany({
        where,
        orderBy: [{ employee: { employeeCode: 'asc' } }, { leaveType: { name: 'asc' } }],
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
          leaveType: true,
        },
      });

    res.json({
      success: true,
      data: quotas.map((q) => ({
        ...q,
        computed: computeLeaveBalance(q, q.leaveType, policy),
      })),
    });
  })
);

router.post(
  '/quotas/initialize-year',
  requirePermission('leaves:manage_quotas'),
  validate({ body: bulkInitSchema }),
  asyncHandler(async (req, res) => {
    const { year, carryForwardFromYear } = req.body;
    const [employees, leaveTypes, policy] = await Promise.all([
      prisma.employee.findMany({ where: { status: { in: ['PREBOARDING', 'ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD'] } } }),
      prisma.leaveType.findMany({ where: { isActive: true } }),
      getActivePolicy(),
    ]);

    let createdCount = 0;
    for (const emp of employees) {
      for (const lt of leaveTypes) {
        let carryForward = 0;
        if (carryForwardFromYear && policy?.autoCarryForward && lt.maxCarryForward > 0) {
          const prev = await prisma.leaveQuota.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId: lt.id,
                year: carryForwardFromYear,
              },
            },
          });
          if (prev) {
            const prevBal = computeLeaveBalance(prev, lt, policy);
            carryForward = Math.min(lt.maxCarryForward, Math.max(0, prevBal.availableDays));
          }
        }
        const existing = await prisma.leaveQuota.findUnique({
          where: {
            employeeId_leaveTypeId_year: { employeeId: emp.id, leaveTypeId: lt.id, year },
          },
        });
        if (!existing) {
          await prisma.leaveQuota.create({
            data: {
              employeeId: emp.id,
              leaveTypeId: lt.id,
              year,
              allocatedDays: lt.defaultAnnualQuota,
              carriedForwardDays: round2(carryForward),
            },
          });
          createdCount += 1;
        }
      }
    }

    await recordAuditLog({
      req,
      action: 'LEAVE_QUOTAS_INITIALIZED',
      entityType: 'LeaveQuota',
      summary: `Initialized ${createdCount} leave quota records for ${year}.`,
    });

    res.json({ success: true, data: { year, createdCount } });
  })
);

router.patch(
  '/quotas/:id',
  requirePermission('leaves:manage_quotas'),
  validate({ body: quotaAdjustSchema }),
  asyncHandler(async (req, res) => {
    const existing = await prisma.leaveQuota.findUnique({
      where: { id: req.params.id },
      include: { leaveType: true, employee: true },
    });
    if (!existing) throw AppError.notFound('Leave quota not found');

    const updated = await prisma.$transaction(async (tx) => {
      await tx.leaveQuota.update({
        where: { id: existing.id },
        data: req.body,
      });
      return recomputeQuotaTotals(tx, existing.employeeId, existing.leaveTypeId, existing.year);
    });

    await recordAuditLog({
      req,
      action: 'LEAVE_QUOTA_ADJUSTED',
      entityType: 'LeaveQuota',
      entityId: existing.id,
      summary: `Adjusted ${existing.leaveType.name} quota for ${existing.employee.firstName} ${existing.employee.lastName} (${existing.year}).`,
      metadata: req.body,
    });

    res.json({ success: true, data: updated });
  })
);

// Preview working days & overdraw impact before applying
router.post(
  '/preview',
  requireAnyPermission('leaves:apply', 'leaves:read_own'),
  validate({ body: previewLeaveSchema }),
  asyncHandler(async (req, res) => {
    const { leaveTypeId, startDate, endDate, isHalfDay = false, employeeId } = req.body;
    const targetEmpId =
      hasPermission(req.user, 'leaves:read_all') && employeeId ? employeeId : req.user.employeeId;
    if (!targetEmpId) throw AppError.badRequest('Employee profile is required');

    const start = toUtcDateOnly(startDate);
    const end = toUtcDateOnly(endDate);
    if (!start || !end || end < start) {
      throw AppError.badRequest('Invalid start/end date range');
    }

    const [policy, leaveType, shiftInfo] = await Promise.all([
      getActivePolicy(),
      prisma.leaveType.findUnique({ where: { id: leaveTypeId } }),
      resolveEmployeeShift(targetEmpId, start),
    ]);
    if (!leaveType) throw AppError.notFound('Leave type not found');

    const effectiveWeekends = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];
    const effectiveHolidays = await getEmployeeEffectiveHolidays(targetEmpId, policy);
    const calc = calculateWorkingDays({
      startDate: start,
      endDate: end,
      weekendDays: effectiveWeekends,
      holidays: effectiveHolidays,
      isHalfDay,
    });

    const leaveYear = getLeaveYearForDate(start, policy?.leaveYearStartMonth || 1);
    const quota = await ensureLeaveQuota(targetEmpId, leaveType, leaveYear);
    const balance = computeLeaveBalance(quota, leaveType, policy);
    const eligibility = evaluateLeaveApplication({
      balance,
      requestedDays: calc.workingDays,
      leaveType,
      policy,
    });

    res.json({
      success: true,
      data: {
        ...calc,
        weekendDays: effectiveWeekends,
        balance,
        eligibility,
      },
    });
  })
);

// Leave Requests list
router.get(
  '/requests',
  requireAnyPermission('leaves:read_own', 'leaves:read_team', 'leaves:read_all', 'leaves:approve'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'leaves:read_all',
      'leaves:read_team'
    );
    const where = {};

    if (req.query.scope === 'me') {
      if (!req.user.employeeId) {
        return res.json({ success: true, data: [], meta: buildPaginationMeta(0, page, limit) });
      }
      where.employeeId = req.user.employeeId;
    } else if (accessibleIds !== null) {
      if (req.query.employeeId) {
        const reqId = String(req.query.employeeId);
        if (!accessibleIds.includes(reqId)) throw AppError.forbidden('Access restricted to your team');
        where.employeeId = reqId;
      } else {
        where.employeeId = { in: accessibleIds };
      }
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }

    if (req.query.status) where.status = String(req.query.status);
    if (req.query.leaveTypeId) where.leaveTypeId = String(req.query.leaveTypeId);

    const [requests, total] = await Promise.all([
      prisma.leaveRequest.findMany({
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
              department: { select: { name: true } },
            },
          },
          leaveType: true,
          reviewedBy: { select: { id: true, firstName: true, lastName: true } },
          logs: {
            orderBy: { createdAt: 'asc' },
            include: { actor: { select: { email: true } } },
          },
        },
      }),
      prisma.leaveRequest.count({ where }),
    ]);

    res.json({ success: true, data: requests, meta: buildPaginationMeta(total, page, limit) });
  })
);

// Apply for leave
router.post(
  '/requests',
  requirePermission('leaves:apply'),
  validate({ body: applyLeaveSchema }),
  asyncHandler(async (req, res) => {
    const canApplyForOthers = hasPermission(req.user, 'leaves:manage_quotas');
    const employeeId =
      canApplyForOthers && req.body.employeeId ? req.body.employeeId : req.user.employeeId;
    if (!employeeId) throw AppError.badRequest('No employee profile linked to account');

    const startDate = toUtcDateOnly(req.body.startDate);
    const endDate = toUtcDateOnly(req.body.endDate);
    if (!startDate || !endDate || endDate < startDate) {
      throw AppError.badRequest('End date must be on or after start date');
    }

    if (req.body.isHalfDay && formatIsoDate(startDate) !== formatIsoDate(endDate)) {
      throw AppError.badRequest('Half-day leave must be for a single date');
    }

    const [employee, leaveType, policy, shiftInfo] = await Promise.all([
      prisma.employee.findUnique({ where: { id: employeeId } }),
      prisma.leaveType.findUnique({ where: { id: req.body.leaveTypeId } }),
      getActivePolicy(),
      resolveEmployeeShift(employeeId, startDate),
    ]);

    if (!employee) throw AppError.notFound('Employee not found');
    if (['EXITED', 'TERMINATED'].includes(employee.status)) {
      throw AppError.badRequest('Cannot apply leave for an exited or terminated employee');
    }
    if (!leaveType || !leaveType.isActive) throw AppError.notFound('Leave type not found');
    if (req.body.isHalfDay && !leaveType.allowHalfDay) {
      throw AppError.badRequest(`Half-day leave is not allowed for ${leaveType.name}`);
    }
    if (leaveType.requiresAttachment && !req.body.attachmentUrl) {
      throw AppError.badRequest(`${leaveType.name} requires an attachment URL (e.g. medical note).`);
    }
    if (leaveType.minNoticeDays > 0 && !canApplyForOthers) {
      const today = toDateOnlyInTimezone(new Date(), policy?.timezone || 'UTC');
      const noticeDays = Math.floor((startDate.getTime() - today.getTime()) / 86400000);
      if (noticeDays < leaveType.minNoticeDays) {
        throw AppError.badRequest(
          `${leaveType.name} requires at least ${leaveType.minNoticeDays} day(s) advance notice.`
        );
      }
    }

    // Overlap check (allows complementary FIRST_HALF + SECOND_HALF on the same date!)
    const candidateOverlaps = await prisma.leaveRequest.findMany({
      where: {
        employeeId,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });
    const reqSession = req.body.isHalfDay ? req.body.halfDaySession || 'FIRST_HALF' : null;
    const overlap = candidateOverlaps.find((existing) => {
      if (req.body.isHalfDay && existing.isHalfDay && formatIsoDate(existing.startDate) === formatIsoDate(startDate)) {
        return existing.halfDaySession === reqSession;
      }
      return true;
    });
    if (overlap) {
      throw AppError.conflict(
        `Overlaps with existing ${overlap.status} request ${overlap.requestNumber} (${formatIsoDate(overlap.startDate)} to ${formatIsoDate(overlap.endDate)})`
      );
    }

    const effectiveWeekends = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];
    const effectiveHolidays = await getEmployeeEffectiveHolidays(employeeId, policy);
    const calc = calculateWorkingDays({
      startDate,
      endDate,
      weekendDays: effectiveWeekends,
      holidays: effectiveHolidays,
      isHalfDay: req.body.isHalfDay,
    });

    if (leaveType.maxConsecutiveDays && calc.workingDays > leaveType.maxConsecutiveDays) {
      throw AppError.badRequest(
        `Cannot exceed ${leaveType.maxConsecutiveDays} consecutive working days for ${leaveType.name}`
      );
    }

    const leaveYearStartMonth = policy?.leaveYearStartMonth || 1;
    const year = getLeaveYearForDate(startDate, leaveYearStartMonth);
    const endLeaveYear = getLeaveYearForDate(endDate, leaveYearStartMonth);
    const quota = await ensureLeaveQuota(employeeId, leaveType, year);
    const balance = computeLeaveBalance(quota, leaveType, policy);
    const eligibility = evaluateLeaveApplication({
      balance,
      requestedDays: calc.workingDays,
      leaveType,
      policy,
    });

    if (!eligibility.allowed) {
      throw AppError.badRequest(eligibility.reason, { balance, calc });
    }

    const created = await prisma.$transaction(async (tx) => {
      const requestNumber = await nextLeaveRequestNumber(year, tx);
      const lr = await tx.leaveRequest.create({
        data: {
          requestNumber,
          employeeId,
          leaveTypeId: leaveType.id,
          startDate,
          endDate,
          isHalfDay: req.body.isHalfDay,
          halfDaySession: req.body.isHalfDay ? req.body.halfDaySession || 'FIRST_HALF' : null,
          totalDays: calc.workingDays,
          paidDays: eligibility.paidDays,
          overdrawnDays: eligibility.overdrawnDays,
          status: 'PENDING',
          reason: req.body.reason,
          attachmentUrl: req.body.attachmentUrl || null,
          currentApproverId: employee.managerId || null,
        },
        include: { leaveType: true, employee: { select: { firstName: true, lastName: true } } },
      });

      await tx.leaveRequestLog.create({
        data: {
          leaveRequestId: lr.id,
          actorUserId: req.user.id,
          action: 'APPLIED',
          toStatus: 'PENDING',
          comment:
            eligibility.overdrawnDays > 0
              ? `Applied ${calc.workingDays}d (${eligibility.paidDays}d paid, ${eligibility.overdrawnDays}d overdrawn)`
              : `Applied ${calc.workingDays} working day(s)`,
        },
      });

      await recomputeQuotaTotals(tx, employeeId, leaveType.id, year, policy);
      if (endLeaveYear !== year) {
        await recomputeQuotaTotals(tx, employeeId, leaveType.id, endLeaveYear, policy);
      }
      return lr;
    });

    await recordAuditLog({
      req,
      action: 'LEAVE_APPLIED',
      entityType: 'LeaveRequest',
      entityId: created.id,
      summary: `${employee.firstName} ${employee.lastName} applied for ${calc.workingDays}d ${leaveType.name}${eligibility.overdrawnDays > 0 ? ` (${eligibility.overdrawnDays}d overdrawn)` : ''}.`,
    });

    if (employee.managerId) {
      const mgr = await prisma.employee.findUnique({
        where: { id: employee.managerId },
        select: { firstName: true, email: true },
      });
      if (mgr?.email) {
        queueEmail({
          toEmail: mgr.email,
          recipientName: mgr.firstName,
          templateKey: 'leave_applied',
          idempotencyKey: `leave-applied:${created.id}`,
          data: {
            employeeName: `${employee.firstName} ${employee.lastName}`,
            leaveTypeName: leaveType.name,
            requestNumber: created.requestNumber,
            totalDays: calc.workingDays,
            startDate: formatIsoDate(startDate),
            endDate: formatIsoDate(endDate),
          },
        });
      }
    }

    res.status(201).json({ success: true, data: created });
  })
);

// Approve
router.post(
  '/requests/:id/approve',
  requirePermission('leaves:approve'),
  validate({ body: reviewSchema }),
  asyncHandler(async (req, res) => {
    const lr = await prisma.leaveRequest.findUnique({
      where: { id: req.params.id },
      include: { leaveType: true, employee: true },
    });
    if (!lr) throw AppError.notFound('Leave request not found');
    assertNotSelfAction(req.user, lr.employeeId, 'approve');

    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'leaves:read_all',
      'leaves:read_team'
    );
    if (accessibleIds !== null && !accessibleIds.includes(lr.employeeId)) {
      throw AppError.forbidden('You can only approve leave requests for your team');
    }

    if (!canTransitionLeaveStatus(lr.status, 'APPROVED')) {
      throw AppError.badRequest(`Cannot approve a request with status ${lr.status}`);
    }

    const [policy, shiftInfo] = await Promise.all([
      getActivePolicy(),
      resolveEmployeeShift(lr.employeeId, lr.startDate),
    ]);

    const updated = await prisma.$transaction(async (tx) => {
      const rec = await tx.leaveRequest.update({
        where: { id: lr.id },
        data: {
          status: 'APPROVED',
          reviewedById: req.user.employeeId || null,
          reviewComment: req.body.reviewComment || null,
          reviewedAt: new Date(),
        },
        include: { leaveType: true },
      });

      await tx.leaveRequestLog.create({
        data: {
          leaveRequestId: lr.id,
          actorUserId: req.user.id,
          action: 'APPROVED',
          fromStatus: lr.status,
          toStatus: 'APPROVED',
          comment: req.body.reviewComment || 'Approved',
        },
      });

      await syncLeaveAttendance(tx, lr, policy, shiftInfo);
      const startLY = getLeaveYearForDate(lr.startDate, policy?.leaveYearStartMonth || 1);
      const endLY = getLeaveYearForDate(lr.endDate, policy?.leaveYearStartMonth || 1);
      await recomputeQuotaTotals(tx, lr.employeeId, lr.leaveTypeId, startLY, policy);
      if (endLY !== startLY) {
        await recomputeQuotaTotals(tx, lr.employeeId, lr.leaveTypeId, endLY, policy);
      }
      return rec;
    });

    await recordAuditLog({
      req,
      action: 'LEAVE_APPROVED',
      entityType: 'LeaveRequest',
      entityId: lr.id,
      summary: `Approved ${lr.requestNumber} (${lr.totalDays}d ${lr.leaveType.name}) for ${lr.employee.firstName} ${lr.employee.lastName}.`,
    });

    if (lr.employee.email) {
      queueEmail({
        toEmail: lr.employee.email,
        recipientName: lr.employee.firstName,
        templateKey: 'leave_decision',
        idempotencyKey: `leave-dec:${lr.id}:APPROVED`,
        data: {
          requestNumber: lr.requestNumber,
          leaveTypeName: lr.leaveType.name,
          status: 'APPROVED',
          startDate: formatIsoDate(lr.startDate),
          endDate: formatIsoDate(lr.endDate),
          comment: req.body.reviewComment || '',
        },
      });
    }

    res.json({ success: true, data: updated });
  })
);

// Reject
router.post(
  '/requests/:id/reject',
  requirePermission('leaves:approve'),
  validate({ body: reviewSchema }),
  asyncHandler(async (req, res) => {
    const lr = await prisma.leaveRequest.findUnique({
      where: { id: req.params.id },
      include: { leaveType: true, employee: true },
    });
    if (!lr) throw AppError.notFound('Leave request not found');
    assertNotSelfAction(req.user, lr.employeeId, 'reject');

    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'leaves:read_all',
      'leaves:read_team'
    );
    if (accessibleIds !== null && !accessibleIds.includes(lr.employeeId)) {
      throw AppError.forbidden('You can only reject leave requests for your team');
    }

    if (!canTransitionLeaveStatus(lr.status, 'REJECTED')) {
      throw AppError.badRequest(`Cannot reject a request with status ${lr.status}`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const rec = await tx.leaveRequest.update({
        where: { id: lr.id },
        data: {
          status: 'REJECTED',
          reviewedById: req.user.employeeId || null,
          reviewComment: req.body.reviewComment || null,
          reviewedAt: new Date(),
        },
        include: { leaveType: true },
      });

      await tx.leaveRequestLog.create({
        data: {
          leaveRequestId: lr.id,
          actorUserId: req.user.id,
          action: 'REJECTED',
          fromStatus: lr.status,
          toStatus: 'REJECTED',
          comment: req.body.reviewComment || 'Rejected',
        },
      });

      const pol = await getActivePolicy();
      const startLY = getLeaveYearForDate(lr.startDate, pol?.leaveYearStartMonth || 1);
      const endLY = getLeaveYearForDate(lr.endDate, pol?.leaveYearStartMonth || 1);
      await recomputeQuotaTotals(tx, lr.employeeId, lr.leaveTypeId, startLY, pol);
      if (endLY !== startLY) {
        await recomputeQuotaTotals(tx, lr.employeeId, lr.leaveTypeId, endLY, pol);
      }
      return rec;
    });

    await recordAuditLog({
      req,
      action: 'LEAVE_REJECTED',
      entityType: 'LeaveRequest',
      entityId: lr.id,
      summary: `Rejected ${lr.requestNumber} for ${lr.employee.firstName} ${lr.employee.lastName}.`,
    });

    if (lr.employee.email) {
      queueEmail({
        toEmail: lr.employee.email,
        recipientName: lr.employee.firstName,
        templateKey: 'leave_decision',
        idempotencyKey: `leave-dec:${lr.id}:REJECTED`,
        data: {
          requestNumber: lr.requestNumber,
          leaveTypeName: lr.leaveType.name,
          status: 'REJECTED',
          startDate: formatIsoDate(lr.startDate),
          endDate: formatIsoDate(lr.endDate),
          comment: req.body.reviewComment || '',
        },
      });
    }

    res.json({ success: true, data: updated });
  })
);

// Cancel (own PENDING/APPROVED, or manager/HR cancel)
router.post(
  '/requests/:id/cancel',
  requireAnyPermission('leaves:apply', 'leaves:approve'),
  validate({ body: cancelSchema }),
  asyncHandler(async (req, res) => {
    const lr = await prisma.leaveRequest.findUnique({
      where: { id: req.params.id },
      include: { leaveType: true, employee: true },
    });
    if (!lr) throw AppError.notFound('Leave request not found');

    const isOwner = lr.employeeId === req.user.employeeId;
    const isApprover = hasPermission(req.user, 'leaves:approve');
    if (!isOwner && !isApprover) {
      throw AppError.forbidden('You can only cancel your own leave requests');
    }
    if (!canTransitionLeaveStatus(lr.status, 'CANCELLED')) {
      throw AppError.badRequest(`Cannot cancel a request with status ${lr.status}`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const rec = await tx.leaveRequest.update({
        where: { id: lr.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelReason: req.body.cancelReason || null,
        },
      });

      await tx.leaveRequestLog.create({
        data: {
          leaveRequestId: lr.id,
          actorUserId: req.user.id,
          action: 'CANCELLED',
          fromStatus: lr.status,
          toStatus: 'CANCELLED',
          comment: req.body.cancelReason || 'Cancelled',
        },
      });

      await revertLeaveAttendance(tx, lr);
      const pol = await getActivePolicy();
      const startLY = getLeaveYearForDate(lr.startDate, pol?.leaveYearStartMonth || 1);
      const endLY = getLeaveYearForDate(lr.endDate, pol?.leaveYearStartMonth || 1);
      await recomputeQuotaTotals(tx, lr.employeeId, lr.leaveTypeId, startLY, pol);
      if (endLY !== startLY) {
        await recomputeQuotaTotals(tx, lr.employeeId, lr.leaveTypeId, endLY, pol);
      }
      return rec;
    });

    await recordAuditLog({
      req,
      action: 'LEAVE_CANCELLED',
      entityType: 'LeaveRequest',
      entityId: lr.id,
      summary: `Cancelled ${lr.requestNumber} (${lr.status} -> CANCELLED) and restored quota balance.`,
    });

    res.json({ success: true, data: updated });
  })
);

export default router;
