import { Router } from 'express';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import {
  eachUtcDate,
  formatIsoDate,
  getLeaveYearForDate,
  getMonthRangeUtc,
  isPublicHoliday,
  isWeekendDay,
  toDateOnlyInTimezone,
} from '../../utils/dates.js';
import { getActivePolicy, getEmployeeEffectiveHolidays, resolveEmployeeShift } from '../../utils/policyHelper.js';
import { getAccessibleEmployeeIds } from '../../utils/scoping.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requirePermission } from '../../middleware/rbac.js';

const router = Router();
router.use(authenticate);

router.get(
  '/summary',
  requirePermission('dashboard:read'),
  asyncHandler(async (req, res) => {
    const policy = await getActivePolicy();
    const tz = policy?.timezone || 'UTC';
    const today = toDateOnlyInTimezone(new Date(), tz);
    const year = getLeaveYearForDate(today, policy?.leaveYearStartMonth || 1);

    const canViewAllPayroll = hasPermission(req.user, 'payroll:read_all');
    const canViewAllLeaves = hasPermission(req.user, 'leaves:read_all') || hasPermission(req.user, 'leaves:approve');
    const canViewRecruitment = hasPermission(req.user, 'recruitment:read');
    const canViewOnboarding = hasPermission(req.user, 'onboarding:read');
    const canViewOffboarding = hasPermission(req.user, 'offboarding:read');
    const canViewAssetsAll = hasPermission(req.user, 'assets:read_all');

    const accessibleLeaveIds = canViewAllLeaves
      ? await getAccessibleEmployeeIds(req.user, 'leaves:read_all', 'leaves:read_team')
      : [];

    const [
      employeesByStatus,
      departments,
      upcomingHolidays,
      pendingLeaves,
      overdrawnQuotas,
      pendingRegs,
      openJobs,
      candidatesByStage,
      activeOnboardings,
      activeOffboardings,
      latestPayroll,
      recentAttendance7d,
      recentLeaves,
      pendingAssetSubmissions,
    ] = await Promise.all([
      prisma.employee.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
      prisma.department.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, code: true, _count: { select: { employees: { where: { deletedAt: null } } } } },
        orderBy: { name: 'asc' },
      }),
      prisma.publicHoliday.findMany({
        where: { date: { gte: today } },
        orderBy: { date: 'asc' },
        take: 5,
      }),
      canViewAllLeaves
        ? prisma.leaveRequest.count({
            where: {
              status: 'PENDING',
              ...(accessibleLeaveIds !== null ? { employeeId: { in: accessibleLeaveIds } } : {}),
            },
          })
        : Promise.resolve(0),
      canViewAllLeaves
        ? prisma.leaveQuota.findMany({
            where: {
              year,
              overdrawnDays: { gt: 0 },
              leaveType: { isPaid: true },
              ...(accessibleLeaveIds !== null ? { employeeId: { in: accessibleLeaveIds } } : {}),
            },
            include: {
              employee: { select: { firstName: true, lastName: true, employeeCode: true } },
              leaveType: { select: { name: true, code: true } },
            },
            take: 10,
          })
        : Promise.resolve([]),
      canViewAllLeaves
        ? prisma.attendanceRegularization.count({
            where: {
              status: 'PENDING',
              ...(accessibleLeaveIds !== null ? { employeeId: { in: accessibleLeaveIds } } : {}),
            },
          })
        : Promise.resolve(0),
      canViewRecruitment ? prisma.jobPosting.count({ where: { status: 'OPEN' } }) : Promise.resolve(0),
      canViewRecruitment ? prisma.candidate.groupBy({ by: ['stage'], _count: { _all: true } }) : Promise.resolve([]),
      canViewOnboarding
        ? prisma.onboardingPlan.count({ where: { status: { in: ['NOT_STARTED', 'IN_PROGRESS'] } } })
        : Promise.resolve(0),
      canViewOffboarding
        ? prisma.offboardingCase.count({
            where: { status: { in: ['INITIATED', 'IN_PROGRESS', 'CLEARANCE_PENDING'] } },
          })
        : Promise.resolve(0),
      canViewAllPayroll
        ? prisma.payrollRun.findFirst({ orderBy: [{ year: 'desc' }, { month: 'desc' }] })
        : Promise.resolve(null),
      prisma.attendanceRecord.groupBy({
        by: ['status'],
        where: {
          date: { gte: new Date(today.getTime() - 7 * 86400000) },
          ...(accessibleLeaveIds !== null && accessibleLeaveIds.length > 0
            ? { employeeId: { in: accessibleLeaveIds } }
            : !canViewAllLeaves && req.user.employeeId
              ? { employeeId: req.user.employeeId }
              : {}),
        },
        _count: { _all: true },
      }),
      canViewAllLeaves
        ? prisma.leaveRequest.findMany({
            where: {
              status: 'PENDING',
              ...(accessibleLeaveIds !== null ? { employeeId: { in: accessibleLeaveIds } } : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: {
              employee: { select: { firstName: true, lastName: true, employeeCode: true } },
              leaveType: { select: { name: true, color: true } },
            },
          })
        : Promise.resolve([]),
      canViewAssetsAll
        ? prisma.assetAllocation.count({ where: { status: 'SUBMISSION_PENDING' } })
        : Promise.resolve(0),
    ]);

    const statusCounts = Object.fromEntries(employeesByStatus.map((g) => [g.status, g._count._all]));
    const totalEmployees = Object.values(statusCounts).reduce((a, b) => a + b, 0);

    // Personal quick snapshot
    let myAttendanceToday = null;
    let myLeaveBalances = [];
    let myAssetsCount = 0;
    if (req.user.employeeId) {
      [myAttendanceToday, myLeaveBalances, myAssetsCount] = await Promise.all([
        prisma.attendanceRecord.findUnique({
          where: { employeeId_date: { employeeId: req.user.employeeId, date: today } },
        }),
        prisma.leaveQuota.findMany({
          where: { employeeId: req.user.employeeId, year },
          include: { leaveType: { select: { name: true, code: true, color: true, isPaid: true } } },
        }),
        prisma.assetAllocation.count({
          where: {
            employeeId: req.user.employeeId,
            status: { in: ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'] },
          },
        }),
      ]);
    }

    res.json({
      success: true,
      data: {
        visibility: {
          canViewAllPayroll,
          canViewAllLeaves,
          canViewRecruitment,
          canViewOnboarding,
          canViewOffboarding,
          canViewAssetsAll,
        },
        kpis: {
          totalEmployees,
          activeEmployees: statusCounts.ACTIVE || 0,
          preboardingCount: statusCounts.PREBOARDING || 0,
          noticePeriodCount: statusCounts.NOTICE_PERIOD || 0,
          pendingLeaves,
          pendingRegularizations: pendingRegs,
          overdrawnLeaveAlerts: overdrawnQuotas.length,
          openJobs,
          activeOnboardings,
          activeOffboardings,
          pendingAssetSubmissions,
          myAssetsCount,
        },
        policySummary: policy
          ? {
              companyName: policy.companyName,
              timezone: policy.timezone,
              weekendDays: policy.weekendDays,
              workHoursPerDay: policy.workHoursPerDay,
              allowOverdrawnLeaves: policy.allowOverdrawnLeaves,
              maxOverdrawnDays: policy.maxOverdrawnDays,
              currency: policy.currency,
            }
          : null,
        charts: {
          departmentHeadcount: departments.map((d) => ({ name: d.code, fullName: d.name, count: d._count.employees })),
          attendanceLast7Days: recentAttendance7d.map((a) => ({ status: a.status, count: a._count._all })),
          recruitmentFunnel: candidatesByStage.map((c) => ({ stage: c.stage, count: c._count._all })),
        },
        pendingLeaveRequests: recentLeaves,
        overdrawnQuotas,
        upcomingHolidays,
        latestPayroll,
        me: {
          attendanceToday: myAttendanceToday,
          leaveBalances: myLeaveBalances,
        },
      },
    });
  })
);

/**
 * Interactive Dashboard Attendance Calendar endpoint (personal OR scoped team heatmap rollup).
 */
router.get(
  '/attendance-calendar',
  requirePermission('dashboard:read'),
  asyncHandler(async (req, res) => {
    const policy = await getActivePolicy();
    const tz = policy?.timezone || 'UTC';
    const today = toDateOnlyInTimezone(new Date(), tz);
    const year = Number(req.query.year || today.getUTCFullYear());
    const month = Math.min(12, Math.max(1, Number(req.query.month || today.getUTCMonth() + 1)));
    const { periodStart, periodEnd } = getMonthRangeUtc(year, month);
    const holidays = policy?.holidays || [];

    const accessibleIds = await getAccessibleEmployeeIds(
      req.user,
      'attendance:read_all',
      'attendance:read_team'
    );
    const canViewTeam = accessibleIds === null || accessibleIds.length > 1;
    const scope = req.query.scope === 'team' && canViewTeam ? 'team' : 'me';

    const allDates = eachUtcDate(periodStart, periodEnd);

    if (scope === 'me') {
      const targetId = req.user.employeeId;
      if (!targetId) {
        return res.json({
          success: true,
          data: { year, month, scope: 'me', canViewTeam, days: [], summary: {} },
        });
      }

      const [shiftInfo, emp, records, approvedLeaves, effectiveHolidays] = await Promise.all([
        resolveEmployeeShift(targetId, periodStart),
        prisma.employee.findUnique({ where: { id: targetId }, select: { joinDate: true, exitDate: true } }),
        prisma.attendanceRecord.findMany({
          where: { employeeId: targetId, date: { gte: periodStart, lte: periodEnd } },
          include: { shift: { select: { name: true, startTime: true, endTime: true, isOvernight: true } } },
        }),
        prisma.leaveRequest.findMany({
          where: {
            employeeId: targetId,
            status: 'APPROVED',
            startDate: { lte: periodEnd },
            endDate: { gte: periodStart },
          },
          include: { leaveType: { select: { name: true, color: true, isPaid: true } } },
        }),
        getEmployeeEffectiveHolidays(targetId, policy, year),
      ]);

      const weekendDays = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];
      const recByIso = new Map(records.map((r) => [formatIsoDate(r.date), r]));

      const summary = { workingDays: 0, present: 0, late: 0, halfDay: 0, wfh: 0, absent: 0, onLeave: 0, holidays: 0, weekends: 0, overtimeMinutes: 0 };

      const days = allDates.map((d) => {
        const iso = formatIsoDate(d);
        const rec = recByIso.get(iso);
        const holidayObj = effectiveHolidays.find((h) => !h.isOptional && isPublicHoliday(d, [h]));
        const isWeekend = isWeekendDay(d, weekendDays);
        const leaveObj = approvedLeaves.find((l) => d >= l.startDate && d <= l.endDate);
        const isBeforeJoin = emp?.joinDate && d < emp.joinDate;
        const isAfterExit = emp?.exitDate && d > emp.exitDate;
        const isFuture = d > today;

        let status = 'UPCOMING';
        if (isBeforeJoin || isAfterExit) status = 'INACTIVE';
        else if (holidayObj) status = 'HOLIDAY';
        else if (isWeekend) status = 'WEEKEND';
        else if (rec) status = rec.status;
        else if (leaveObj) status = 'ON_LEAVE';
        else if (!isFuture) status = 'ABSENT';

        if (!isBeforeJoin && !isAfterExit) {
          if (status === 'HOLIDAY') summary.holidays += 1;
          else if (status === 'WEEKEND') summary.weekends += 1;
          else summary.workingDays += 1;

          if (status === 'PRESENT') summary.present += 1;
          else if (status === 'LATE') summary.late += 1;
          else if (status === 'HALF_DAY') summary.halfDay += 1;
          else if (status === 'WORK_FROM_HOME') summary.wfh += 1;
          else if (status === 'ON_LEAVE') summary.onLeave += 1;
          else if (status === 'ABSENT') summary.absent += 1;
          if (rec?.overtimeMinutes) summary.overtimeMinutes += rec.overtimeMinutes;
        }

        return {
          date: iso,
          day: d.getUTCDate(),
          dayOfWeek: d.getUTCDay(),
          status,
          holidayName: holidayObj?.name || null,
          leaveType: leaveObj?.leaveType || null,
          isToday: iso === formatIsoDate(today),
          record: rec
            ? {
                clockIn: rec.clockIn,
                clockOut: rec.clockOut,
                effectiveMinutes: rec.effectiveMinutes,
                lateMinutes: rec.lateMinutes,
                overtimeMinutes: rec.overtimeMinutes,
                isRegularized: rec.isRegularized,
                notes: rec.notes,
                shift: rec.shift,
              }
            : null,
        };
      });

      return res.json({
        success: true,
        data: { year, month, scope: 'me', canViewTeam, weekendDays, today: formatIsoDate(today), days, summary },
      });
    }

    // Team / Org daily rollup heatmap
    const empWhere = { deletedAt: null, status: { in: ['ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD'] } };
    if (accessibleIds !== null) empWhere.id = { in: accessibleIds };

    const [teamEmployees, teamRecords, teamLeaves] = await Promise.all([
      prisma.employee.findMany({
        where: empWhere,
        select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          employeeId: accessibleIds !== null ? { in: accessibleIds } : undefined,
          date: { gte: periodStart, lte: periodEnd },
        },
        select: { employeeId: true, date: true, status: true, lateMinutes: true, overtimeMinutes: true },
      }),
      prisma.leaveRequest.findMany({
        where: {
          employeeId: accessibleIds !== null ? { in: accessibleIds } : undefined,
          status: 'APPROVED',
          startDate: { lte: periodEnd },
          endDate: { gte: periodStart },
        },
        select: { employeeId: true, startDate: true, endDate: true, leaveType: { select: { name: true } } },
      }),
    ]);

    const empMap = new Map(teamEmployees.map((e) => [e.id, e]));
    const weekendDays = policy?.weekendDays || [0, 6];
    const recordsByDate = new Map();
    for (const r of teamRecords) {
      const iso = formatIsoDate(r.date);
      if (!recordsByDate.has(iso)) recordsByDate.set(iso, []);
      recordsByDate.get(iso).push(r);
    }

    const days = allDates.map((d) => {
      const iso = formatIsoDate(d);
      const holidayObj = holidays.find((h) => !h.isOptional && isPublicHoliday(d, [h]));
      const isWeekend = isWeekendDay(d, weekendDays);
      const dayRecs = recordsByDate.get(iso) || [];
      const counts = { PRESENT: 0, LATE: 0, WORK_FROM_HOME: 0, HALF_DAY: 0, ON_LEAVE: 0, ABSENT: 0 };
      const details = [];

      for (const r of dayRecs) {
        if (counts[r.status] !== undefined) counts[r.status] += 1;
        const emp = empMap.get(r.employeeId);
        if (emp) details.push({ name: `${emp.firstName} ${emp.lastName}`, status: r.status, lateMinutes: r.lateMinutes });
      }
      for (const lv of teamLeaves) {
        if (d >= lv.startDate && d <= lv.endDate) {
          const alreadyLogged = dayRecs.some((r) => r.employeeId === lv.employeeId && r.status === 'ON_LEAVE');
          if (!alreadyLogged) {
            counts.ON_LEAVE += 1;
            const emp = empMap.get(lv.employeeId);
            if (emp) details.push({ name: `${emp.firstName} ${emp.lastName}`, status: 'ON_LEAVE', leaveName: lv.leaveType.name });
          }
        }
      }

      return {
        date: iso,
        day: d.getUTCDate(),
        dayOfWeek: d.getUTCDay(),
        status: holidayObj ? 'HOLIDAY' : isWeekend ? 'WEEKEND' : d > today ? 'UPCOMING' : 'TEAM_DAY',
        holidayName: holidayObj?.name || null,
        isToday: iso === formatIsoDate(today),
        counts,
        teamSize: teamEmployees.length,
        details,
      };
    });

    res.json({
      success: true,
      data: {
        year,
        month,
        scope: 'team',
        canViewTeam,
        weekendDays,
        today: formatIsoDate(today),
        days,
        summary: { teamSize: teamEmployees.length },
      },
    });
  })
);

export default router;
