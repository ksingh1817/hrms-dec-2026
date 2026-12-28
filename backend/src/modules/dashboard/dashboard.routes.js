import { Router } from 'express';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { toUtcDateOnly } from '../../utils/dates.js';
import { getActivePolicy } from '../../utils/policyHelper.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';

const router = Router();
router.use(authenticate);

router.get(
  '/summary',
  requirePermission('dashboard:read'),
  asyncHandler(async (req, res) => {
    const today = toUtcDateOnly(new Date());
    const year = today.getUTCFullYear();

    const [
      policy,
      employeesByStatus,
      departments,
      pendingLeaves,
      overdrawnQuotas,
      pendingRegs,
      openJobs,
      candidatesByStage,
      activeOnboardings,
      activeOffboardings,
      latestPayroll,
      upcomingHolidays,
      todayAttendance,
      recentLeaves,
    ] = await Promise.all([
      getActivePolicy(),
      prisma.employee.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.department.findMany({
        select: { id: true, name: true, code: true, _count: { select: { employees: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.leaveRequest.count({ where: { status: 'PENDING' } }),
      prisma.leaveQuota.findMany({
        where: { year, overdrawnDays: { gt: 0 }, leaveType: { isPaid: true } },
        include: {
          employee: { select: { firstName: true, lastName: true, employeeCode: true } },
          leaveType: { select: { name: true, code: true } },
        },
        take: 10,
      }),
      prisma.attendanceRegularization.count({ where: { status: 'PENDING' } }),
      prisma.jobPosting.count({ where: { status: 'OPEN' } }),
      prisma.candidate.groupBy({ by: ['stage'], _count: { _all: true } }),
      prisma.onboardingPlan.count({ where: { status: { in: ['NOT_STARTED', 'IN_PROGRESS'] } } }),
      prisma.offboardingCase.count({
        where: { status: { in: ['INITIATED', 'IN_PROGRESS', 'CLEARANCE_PENDING'] } },
      }),
      prisma.payrollRun.findFirst({ orderBy: [{ year: 'desc' }, { month: 'desc' }] }),
      prisma.publicHoliday.findMany({
        where: { date: { gte: today } },
        orderBy: { date: 'asc' },
        take: 5,
      }),
      prisma.attendanceRecord.groupBy({
        by: ['status'],
        where: { date: { gte: new Date(today.getTime() - 7 * 86400000) } },
        _count: { _all: true },
      }),
      prisma.leaveRequest.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          employee: { select: { firstName: true, lastName: true, employeeCode: true } },
          leaveType: { select: { name: true, color: true } },
        },
      }),
    ]);

    const statusCounts = Object.fromEntries(employeesByStatus.map((g) => [g.status, g._count._all]));
    const totalEmployees = Object.values(statusCounts).reduce((a, b) => a + b, 0);

    // Personal quick snapshot
    let myAttendanceToday = null;
    let myLeaveBalances = [];
    if (req.user.employeeId) {
      [myAttendanceToday, myLeaveBalances] = await Promise.all([
        prisma.attendanceRecord.findUnique({
          where: { employeeId_date: { employeeId: req.user.employeeId, date: today } },
        }),
        prisma.leaveQuota.findMany({
          where: { employeeId: req.user.employeeId, year },
          include: { leaveType: { select: { name: true, code: true, color: true, isPaid: true } } },
        }),
      ]);
    }

    res.json({
      success: true,
      data: {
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
        },
        policySummary: policy
          ? {
              companyName: policy.companyName,
              weekendDays: policy.weekendDays,
              workHoursPerDay: policy.workHoursPerDay,
              allowOverdrawnLeaves: policy.allowOverdrawnLeaves,
              maxOverdrawnDays: policy.maxOverdrawnDays,
              currency: policy.currency,
            }
          : null,
        charts: {
          departmentHeadcount: departments.map((d) => ({ name: d.code, fullName: d.name, count: d._count.employees })),
          attendanceLast7Days: todayAttendance.map((a) => ({ status: a.status, count: a._count._all })),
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

export default router;
