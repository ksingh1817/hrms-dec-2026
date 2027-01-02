import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { formatIsoDate, getMonthRangeUtc, toDateOnlyInTimezone, toUtcDateOnly } from '../../utils/dates.js';
import { evaluateAttendance } from '../../utils/domainLogic.js';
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

const clockSchema = z.object({
  notes: z.string().max(300).optional().nullable(),
  workFromHome: z.boolean().optional().default(false),
});

const manualAttendanceSchema = z.object({
  employeeId: z.string().uuid(),
  date: z.string().min(8),
  clockIn: z.string().optional().nullable(),
  clockOut: z.string().optional().nullable(),
  status: z
    .enum(['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'WEEKEND', 'HOLIDAY', 'WORK_FROM_HOME'])
    .optional(),
  notes: z.string().max(300).optional().nullable(),
});

const regularizationCreateSchema = z.object({
  date: z.string().min(8),
  requestedClockIn: z.string().min(8),
  requestedClockOut: z.string().min(8),
  reason: z.string().min(5).max(500),
});

const regularizationReviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reviewComment: z.string().max(400).optional().nullable(),
});

async function maybeCreateOvertimeRequest({ req, employeeId, record, evaluation, policy }) {
  if (!evaluation?.overtimeMinutes || evaluation.overtimeMinutes <= 0) return null;
  const existing = await prisma.overtimeRequest.findUnique({
    where: { employeeId_date: { employeeId, date: record.date } },
  });
  if (existing && existing.status !== 'PENDING') return existing;

  const category = evaluation.isHoliday ? 'HOLIDAY' : evaluation.isWeekend ? 'WEEKEND' : 'REGULAR';
  const rateMultiplier =
    category === 'REGULAR'
      ? Number(policy?.overtimeRateMultiplier ?? 1.5)
      : Number(policy?.overtimeWeekendMultiplier ?? policy?.overtimeRateMultiplier ?? 2.0);

  let saved;
  if (existing) {
    saved = await prisma.overtimeRequest.update({
      where: { id: existing.id },
      data: {
        attendanceRecordId: record.id,
        category,
        regularMinutes: Math.max(0, evaluation.effectiveMinutes - evaluation.overtimeMinutes),
        overtimeMinutes: evaluation.overtimeMinutes,
        rateMultiplier,
        requiresHrApproval: Boolean(policy?.overtimeRequireHrApproval),
      },
    });
  } else {
    const requestNumber = await nextOvertimeRequestNumber(record.date.getUTCFullYear());
    saved = await prisma.overtimeRequest.create({
      data: {
        requestNumber,
        employeeId,
        attendanceRecordId: record.id,
        date: record.date,
        category,
        regularMinutes: Math.max(0, evaluation.effectiveMinutes - evaluation.overtimeMinutes),
        overtimeMinutes: evaluation.overtimeMinutes,
        rateMultiplier,
        reason: `Auto-detected ${category.toLowerCase()} overtime from attendance`,
        status: 'PENDING',
        requiresHrApproval: Boolean(policy?.overtimeRequireHrApproval),
      },
    });

    const emp = await prisma.employee.findUnique({
      where: { id: employeeId },
      select: { firstName: true, lastName: true, manager: { select: { firstName: true, email: true } } },
    });
    if (emp?.manager?.email) {
      queueEmail({
        toEmail: emp.manager.email,
        recipientName: emp.manager.firstName,
        templateKey: 'overtime_requested',
        idempotencyKey: `ot-auto:${saved.id}`,
        data: {
          employeeName: `${emp.firstName} ${emp.lastName}`,
          requestNumber: saved.requestNumber,
          overtimeMinutes: saved.overtimeMinutes,
          category: saved.category,
          date: formatIsoDate(record.date),
        },
      });
    }
    await recordAuditLog({
      req,
      action: 'OVERTIME_AUTO_DETECTED',
      entityType: 'OvertimeRequest',
      entityId: saved.id,
      summary: `Auto-created ${saved.requestNumber} (${saved.overtimeMinutes}m ${category}) awaiting approval.`,
    });
  }
  return saved;
}

router.get(
  '/today',
  requireAnyPermission('attendance:clock', 'attendance:read_own'),
  asyncHandler(async (req, res) => {
    if (!req.user.employeeId) {
      return res.json({ success: true, data: { record: null, shift: null, policy: null } });
    }
    const policy = await getActivePolicy();
    const tz = policy?.timezone || 'UTC';
    const today = toDateOnlyInTimezone(new Date(), tz);
    const yesterday = new Date(today.getTime() - 86400000);

    // Prefer an active open session (handles overnight shifts crossing midnight!)
    const [openSession, todayRecord, shiftInfo] = await Promise.all([
      prisma.attendanceRecord.findFirst({
        where: {
          employeeId: req.user.employeeId,
          clockIn: { not: null },
          clockOut: null,
          date: { gte: yesterday },
        },
        orderBy: { date: 'desc' },
        include: { shift: true },
      }),
      prisma.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId: req.user.employeeId, date: today } },
        include: { shift: true },
      }),
      resolveEmployeeShift(req.user.employeeId, today),
    ]);

    const record = openSession || todayRecord;

    res.json({
      success: true,
      data: {
        date: formatIsoDate(today),
        timezone: tz,
        record,
        isOpenOvernight: Boolean(openSession && formatIsoDate(openSession.date) !== formatIsoDate(today)),
        shift: shiftInfo.shift,
        weekendDays: shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6],
        policy: policy
          ? {
              timezone: policy.timezone,
              weekendDays: policy.weekendDays,
              workHoursPerDay: policy.workHoursPerDay,
              defaultGraceMinutes: policy.defaultGraceMinutes,
              overtimeEnabled: policy.overtimeEnabled,
            }
          : null,
      },
    });
  })
);

router.post(
  '/clock-in',
  requirePermission('attendance:clock'),
  validate({ body: clockSchema }),
  asyncHandler(async (req, res) => {
    const employeeId = req.user.employeeId;
    if (!employeeId) throw AppError.badRequest('No employee profile linked to this account');

    const now = new Date();
    const policy = await getActivePolicy();
    const today = toDateOnlyInTimezone(now, policy?.timezone || 'UTC');

    const openPrior = await prisma.attendanceRecord.findFirst({
      where: {
        employeeId,
        clockIn: { not: null },
        clockOut: null,
        date: { gte: new Date(today.getTime() - 86400000) },
      },
    });
    if (openPrior) {
      throw AppError.conflict(`You already have an open shift from ${formatIsoDate(openPrior.date)}. Please clock out first.`);
    }

    const existing = await prisma.attendanceRecord.findUnique({
      where: { employeeId_date: { employeeId, date: today } },
    });
    if (existing?.clockIn) {
      throw AppError.conflict('You have already clocked in today');
    }

    const [shiftInfo, holidays] = await Promise.all([
      resolveEmployeeShift(employeeId, today),
      getEmployeeEffectiveHolidays(employeeId, policy, today.getUTCFullYear()),
    ]);

    const evaluation = evaluateAttendance({
      date: today,
      clockIn: now,
      clockOut: null,
      shift: shiftInfo.shift,
      policy,
      holidays,
      weekendDaysOverride: shiftInfo.weekendDaysOverride,
    });

    const finalStatus =
      req.body.workFromHome && !evaluation.isWeekend && !evaluation.isHoliday
        ? 'WORK_FROM_HOME'
        : evaluation.status;

    const record = await prisma.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId, date: today } },
      update: {
        shiftId: shiftInfo.shift?.id || null,
        clockIn: now,
        breakMinutes: evaluation.breakMinutes,
        lateMinutes: evaluation.lateMinutes,
        isWeekend: evaluation.isWeekend,
        isHoliday: evaluation.isHoliday,
        status: finalStatus,
        source: 'WEB',
        notes: req.body.notes,
      },
      create: {
        employeeId,
        shiftId: shiftInfo.shift?.id || null,
        date: today,
        clockIn: now,
        breakMinutes: evaluation.breakMinutes,
        lateMinutes: evaluation.lateMinutes,
        isWeekend: evaluation.isWeekend,
        isHoliday: evaluation.isHoliday,
        status: finalStatus,
        source: 'WEB',
        notes: req.body.notes,
      },
      include: { shift: true },
    });

    res.status(201).json({ success: true, data: record });
  })
);

router.post(
  '/clock-out',
  requirePermission('attendance:clock'),
  validate({ body: clockSchema.partial() }),
  asyncHandler(async (req, res) => {
    const employeeId = req.user.employeeId;
    if (!employeeId) throw AppError.badRequest('No employee profile linked to this account');

    const now = new Date();
    const policy = await getActivePolicy();
    const today = toDateOnlyInTimezone(now, policy?.timezone || 'UTC');
    const lookbackDate = new Date(today.getTime() - 2 * 86400000);

    // Find latest open clock-in session (supports overnight shifts ending on the next day!)
    const existing = await prisma.attendanceRecord.findFirst({
      where: {
        employeeId,
        clockIn: { not: null },
        clockOut: null,
        date: { gte: lookbackDate, lte: today },
      },
      orderBy: { date: 'desc' },
    });

    if (!existing) {
      const todayCompleted = await prisma.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId, date: today } },
      });
      if (todayCompleted?.clockOut) {
        throw AppError.conflict('You have already clocked out today');
      }
      throw AppError.badRequest('Please clock in first before clocking out');
    }

    const [shiftInfo, holidays] = await Promise.all([
      resolveEmployeeShift(employeeId, existing.date),
      getEmployeeEffectiveHolidays(employeeId, policy, existing.date.getUTCFullYear()),
    ]);

    const evaluation = evaluateAttendance({
      date: existing.date,
      clockIn: existing.clockIn,
      clockOut: now,
      shift: shiftInfo.shift,
      policy,
      holidays,
      weekendDaysOverride: shiftInfo.weekendDaysOverride,
    });

    const preserveWfh = existing.status === 'WORK_FROM_HOME' && !evaluation.isWeekend && !evaluation.isHoliday;

    const record = await prisma.attendanceRecord.update({
      where: { id: existing.id },
      data: {
        clockOut: now,
        totalMinutes: evaluation.totalMinutes,
        effectiveMinutes: evaluation.effectiveMinutes,
        breakMinutes: evaluation.breakMinutes,
        lateMinutes: evaluation.lateMinutes,
        earlyExitMinutes: evaluation.earlyExitMinutes,
        overtimeMinutes: evaluation.overtimeMinutes,
        status: preserveWfh ? 'WORK_FROM_HOME' : evaluation.status,
        notes: req.body.notes ?? existing.notes,
      },
      include: { shift: true },
    });

    const overtimeRequest = await maybeCreateOvertimeRequest({ req, employeeId, record, evaluation, policy });

    res.json({ success: true, data: { ...record, overtimeRequest } });
  })
);

router.get(
  '/records',
  requireAnyPermission('attendance:read_own', 'attendance:read_team', 'attendance:read_all'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 30, 200);
    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'attendance:read_all',
      'attendance:read_team'
    );
    const year = Number(req.query.year || new Date().getUTCFullYear());
    const month = Number(req.query.month || new Date().getUTCMonth() + 1);
    const { periodStart, periodEnd } = getMonthRangeUtc(year, month);

    const where = {
      date: { gte: periodStart, lte: periodEnd },
    };

    if (req.query.scope === 'me') {
      if (!req.user.employeeId) {
        return res.json({
          success: true,
          data: { records: [], summary: {}, period: { year, month } },
          meta: buildPaginationMeta(0, page, limit),
        });
      }
      where.employeeId = req.user.employeeId;
    } else if (accessibleIds !== null) {
      if (req.query.employeeId) {
        const reqId = String(req.query.employeeId);
        if (!accessibleIds.includes(reqId)) throw AppError.forbidden('You can only view attendance for your team');
        where.employeeId = reqId;
      } else {
        where.employeeId = { in: accessibleIds };
      }
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }

    if (req.query.status) {
      where.status = String(req.query.status);
    }

    const [records, total, summaryRows] = await Promise.all([
      prisma.attendanceRecord.findMany({
        where,
        skip,
        take,
        orderBy: [{ date: 'desc' }, { employee: { employeeCode: 'asc' } }],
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
          shift: { select: { id: true, name: true, code: true, startTime: true, endTime: true, color: true } },
        },
      }),
      prisma.attendanceRecord.count({ where }),
      prisma.attendanceRecord.findMany({
        where,
        select: { status: true, effectiveMinutes: true, lateMinutes: true, overtimeMinutes: true },
      }),
    ]);

    const summary = summaryRows.reduce(
      (acc, r) => {
        acc.total += 1;
        acc[r.status] = (acc[r.status] || 0) + 1;
        acc.totalEffectiveMinutes += r.effectiveMinutes || 0;
        acc.totalLateMinutes += r.lateMinutes || 0;
        acc.totalOvertimeMinutes += r.overtimeMinutes || 0;
        return acc;
      },
      { total: 0, totalEffectiveMinutes: 0, totalLateMinutes: 0, totalOvertimeMinutes: 0 }
    );

    res.json({
      success: true,
      data: { records, summary, period: { year, month } },
      meta: buildPaginationMeta(total, page, limit),
    });
  })
);

router.post(
  '/manual',
  requirePermission('attendance:manage'),
  validate({ body: manualAttendanceSchema }),
  asyncHandler(async (req, res) => {
    const { employeeId, status, notes } = req.body;
    const date = toUtcDateOnly(req.body.date);
    if (!date) throw AppError.badRequest('Invalid attendance date');

    const clockIn = req.body.clockIn ? new Date(req.body.clockIn) : null;
    const clockOut = req.body.clockOut ? new Date(req.body.clockOut) : null;
    if (clockIn && clockOut && clockOut <= clockIn) {
      throw AppError.badRequest('Clock-out must be after clock-in');
    }

    const [policy, shiftInfo] = await Promise.all([
      getActivePolicy(),
      resolveEmployeeShift(employeeId, date),
    ]);
    const holidays = await getEmployeeEffectiveHolidays(employeeId, policy, date.getUTCFullYear());

    const evaluation = evaluateAttendance({
      date,
      clockIn,
      clockOut,
      shift: shiftInfo.shift,
      policy,
      holidays,
      weekendDaysOverride: shiftInfo.weekendDaysOverride,
    });

    const record = await prisma.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId, date } },
      update: {
        shiftId: shiftInfo.shift?.id || null,
        clockIn,
        clockOut,
        ...evaluation,
        status: status || evaluation.status,
        source: 'MANUAL',
        notes,
      },
      create: {
        employeeId,
        shiftId: shiftInfo.shift?.id || null,
        date,
        clockIn,
        clockOut,
        ...evaluation,
        status: status || evaluation.status,
        source: 'MANUAL',
        notes,
      },
    });

    await recordAuditLog({
      req,
      action: 'ATTENDANCE_MANUAL_UPSERT',
      entityType: 'AttendanceRecord',
      entityId: record.id,
      summary: `Manually recorded attendance (${record.status}) for ${req.body.date}.`,
    });

    await maybeCreateOvertimeRequest({ req, employeeId, record, evaluation, policy });

    res.status(201).json({ success: true, data: record });
  })
);

// Regularization Requests
router.get(
  '/regularizations',
  requireAnyPermission('attendance:read_own', 'attendance:read_team', 'attendance:read_all', 'attendance:manage'),
  asyncHandler(async (req, res) => {
    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'attendance:read_all',
      'attendance:read_team'
    );
    const where = {};
    if (req.query.scope === 'me') {
      if (!req.user.employeeId) return res.json({ success: true, data: [] });
      where.employeeId = req.user.employeeId;
    } else if (accessibleIds !== null) {
      where.employeeId = { in: accessibleIds };
    }
    if (req.query.status) where.status = String(req.query.status);

    const list = await prisma.attendanceRegularization.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } },
        },
        reviewedBy: { select: { id: true, firstName: true, lastName: true } },
        attendanceRecord: { select: { id: true, status: true, clockIn: true, clockOut: true, lateMinutes: true } },
      },
    });
    res.json({ success: true, data: list });
  })
);

router.post(
  '/regularizations',
  requirePermission('attendance:clock'),
  validate({ body: regularizationCreateSchema }),
  asyncHandler(async (req, res) => {
    if (!req.user.employeeId) throw AppError.badRequest('No employee profile linked');
    const date = toUtcDateOnly(req.body.date);
    const requestedClockIn = new Date(req.body.requestedClockIn);
    const requestedClockOut = new Date(req.body.requestedClockOut);
    if (!date || Number.isNaN(requestedClockIn.getTime()) || Number.isNaN(requestedClockOut.getTime())) {
      throw AppError.badRequest('Invalid date or time values');
    }
    if (requestedClockOut <= requestedClockIn) {
      throw AppError.badRequest('Requested clock-out must be after clock-in');
    }

    const policy = await getActivePolicy();
    const maxDays = Number(policy?.attendanceRegularizationDays || 7);
    const today = toDateOnlyInTimezone(new Date(), policy?.timezone || 'UTC');
    const diffDays = Math.floor((today.getTime() - date.getTime()) / 86400000);
    if (diffDays > maxDays) {
      throw AppError.badRequest(`Regularization requests must be submitted within ${maxDays} days of the attendance date.`);
    }

    const existingRecord = await prisma.attendanceRecord.findUnique({
      where: { employeeId_date: { employeeId: req.user.employeeId, date } },
    });

    const created = await prisma.attendanceRegularization.create({
      data: {
        attendanceRecordId: existingRecord?.id || null,
        employeeId: req.user.employeeId,
        date,
        requestedClockIn,
        requestedClockOut,
        reason: req.body.reason,
        status: 'PENDING',
      },
    });
    res.status(201).json({ success: true, data: created });
  })
);

router.post(
  '/regularizations/:id/review',
  requirePermission('attendance:manage'),
  validate({ body: regularizationReviewSchema }),
  asyncHandler(async (req, res) => {
    const reg = await prisma.attendanceRegularization.findUnique({
      where: { id: req.params.id },
    });
    if (!reg) throw AppError.notFound('Regularization request not found');
    assertNotSelfAction(req.user, reg.employeeId, 'review');

    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'attendance:read_all',
      'attendance:read_team'
    );
    if (accessibleIds !== null && !accessibleIds.includes(reg.employeeId)) {
      throw AppError.forbidden('You can only review regularization requests for your team');
    }

    if (reg.status !== 'PENDING') {
      throw AppError.badRequest(`Request is already ${reg.status}`);
    }

    const { action, reviewComment } = req.body;
    const status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';

    const result = await prisma.$transaction(async (tx) => {
      let recordId = reg.attendanceRecordId;
      if (action === 'APPROVE') {
        const [policy, shiftInfo] = await Promise.all([
          getActivePolicy(),
          resolveEmployeeShift(reg.employeeId, reg.date),
        ]);
        const evaluation = evaluateAttendance({
          date: reg.date,
          clockIn: reg.requestedClockIn,
          clockOut: reg.requestedClockOut,
          shift: shiftInfo.shift,
          policy,
          holidays: policy?.holidays || [],
          weekendDaysOverride: shiftInfo.weekendDaysOverride,
        });

        const upserted = await tx.attendanceRecord.upsert({
          where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } },
          update: {
            shiftId: shiftInfo.shift?.id || null,
            clockIn: reg.requestedClockIn,
            clockOut: reg.requestedClockOut,
            ...evaluation,
            isRegularized: true,
            source: 'MANUAL',
            notes: `Regularized: ${reg.reason}`,
          },
          create: {
            employeeId: reg.employeeId,
            shiftId: shiftInfo.shift?.id || null,
            date: reg.date,
            clockIn: reg.requestedClockIn,
            clockOut: reg.requestedClockOut,
            ...evaluation,
            isRegularized: true,
            source: 'MANUAL',
            notes: `Regularized: ${reg.reason}`,
          },
        });
        recordId = upserted.id;
      }

      return tx.attendanceRegularization.update({
        where: { id: reg.id },
        data: {
          attendanceRecordId: recordId,
          status,
          reviewedById: req.user.employeeId || null,
          reviewComment,
          reviewedAt: new Date(),
        },
      });
    });

    await recordAuditLog({
      req,
      action: `ATTENDANCE_REG_${status}`,
      entityType: 'AttendanceRegularization',
      entityId: reg.id,
      summary: `${status} attendance regularization for ${formatIsoDate(reg.date)}.`,
    });

    const regEmp = await prisma.employee.findUnique({
      where: { id: reg.employeeId },
      select: { firstName: true, email: true },
    });
    if (regEmp?.email) {
      queueEmail({
        toEmail: regEmp.email,
        recipientName: regEmp.firstName,
        templateKey: 'regularization_decision',
        idempotencyKey: `reg-dec:${reg.id}:${status}`,
        data: { date: formatIsoDate(reg.date), status, comment: reviewComment || '' },
      });
    }

    res.json({ success: true, data: result });
  })
);

export default router;
