import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { calculateWorkingDays, getMonthRangeUtc, round2, toUtcDateOnly } from '../../utils/dates.js';
import { computePayslipBreakdown } from '../../utils/domainLogic.js';
import { getActivePolicy, resolveEmployeeShift } from '../../utils/policyHelper.js';
import { recordAuditLog } from '../../utils/audit.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const componentSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(20),
  type: z.enum(['EARNING', 'DEDUCTION']),
  calculationType: z.enum(['FIXED', 'PERCENT_OF_BASIC']).optional().default('FIXED'),
  defaultValue: z.number().min(0),
  isTaxable: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
  description: z.string().max(300).optional().nullable(),
});

const employeeSalarySchema = z.object({
  employeeId: z.string().uuid(),
  baseSalary: z.number().min(0),
  effectiveFrom: z.string().min(8),
  currency: z.string().max(5).optional().default('USD'),
  notes: z.string().max(300).optional().nullable(),
  components: z
    .array(z.object({ componentId: z.string().uuid(), value: z.number().min(0) }))
    .optional(),
});

const runPayrollSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
  notes: z.string().max(400).optional().nullable(),
});

// Salary Components
router.get(
  '/components',
  requirePermission('payroll:read_all'),
  asyncHandler(async (_req, res) => {
    const components = await prisma.salaryComponent.findMany({
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
    res.json({ success: true, data: components });
  })
);

router.post(
  '/components',
  requirePermission('payroll:manage'),
  validate({ body: componentSchema }),
  asyncHandler(async (req, res) => {
    const comp = await prisma.salaryComponent.create({
      data: { ...req.body, code: req.body.code.toUpperCase() },
    });
    res.status(201).json({ success: true, data: comp });
  })
);

// Employee Compensation
router.get(
  '/salaries',
  requirePermission('payroll:read_all'),
  asyncHandler(async (_req, res) => {
    const salaries = await prisma.employeeSalary.findMany({
      where: { isActive: true },
      orderBy: { employee: { employeeCode: 'asc' } },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            status: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
        components: { include: { component: true } },
      },
    });
    res.json({ success: true, data: salaries });
  })
);

router.post(
  '/salaries',
  requirePermission('payroll:manage'),
  validate({ body: employeeSalarySchema }),
  asyncHandler(async (req, res) => {
    const effectiveFrom = toUtcDateOnly(req.body.effectiveFrom);
    if (!effectiveFrom) throw AppError.badRequest('Invalid effectiveFrom date');

    const defaultComps = await prisma.salaryComponent.findMany({ where: { isActive: true } });
    const provided = req.body.components?.length
      ? req.body.components
      : defaultComps.map((c) => ({ componentId: c.id, value: c.defaultValue }));

    const salary = await prisma.$transaction(async (tx) => {
      await tx.employeeSalary.updateMany({
        where: { employeeId: req.body.employeeId, isActive: true },
        data: { isActive: false },
      });
      return tx.employeeSalary.create({
        data: {
          employeeId: req.body.employeeId,
          baseSalary: req.body.baseSalary,
          effectiveFrom,
          currency: req.body.currency,
          notes: req.body.notes,
          isActive: true,
          components: { create: provided },
        },
        include: { components: { include: { component: true } } },
      });
    });

    await recordAuditLog({
      req,
      action: 'SALARY_UPDATED',
      entityType: 'EmployeeSalary',
      entityId: salary.id,
      summary: `Assigned base salary ${req.body.baseSalary} ${req.body.currency}.`,
    });

    res.status(201).json({ success: true, data: salary });
  })
);

// Payroll Runs
router.get(
  '/runs',
  requirePermission('payroll:read_all'),
  asyncHandler(async (_req, res) => {
    const runs = await prisma.payrollRun.findMany({
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        processedBy: { select: { firstName: true, lastName: true } },
        approvedBy: { select: { firstName: true, lastName: true } },
        _count: { select: { payslips: true } },
      },
    });
    res.json({ success: true, data: runs });
  })
);

router.get(
  '/runs/:id',
  requirePermission('payroll:read_all'),
  asyncHandler(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({
      where: { id: req.params.id },
      include: {
        payslips: {
          orderBy: { payslipNumber: 'asc' },
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                email: true,
                department: { select: { name: true } },
                designation: { select: { title: true } },
              },
            },
          },
        },
      },
    });
    if (!run) throw AppError.notFound('Payroll run not found');
    res.json({ success: true, data: run });
  })
);

router.post(
  '/runs/generate',
  requirePermission('payroll:manage'),
  validate({ body: runPayrollSchema }),
  asyncHandler(async (req, res) => {
    const { month, year, notes } = req.body;
    const existing = await prisma.payrollRun.findUnique({ where: { month_year: { month, year } } });
    if (existing) {
      throw AppError.conflict(`Payroll run for ${year}-${String(month).padStart(2, '0')} already exists`);
    }

    const { periodStart, periodEnd } = getMonthRangeUtc(year, month);
    const [policy, employees] = await Promise.all([
      getActivePolicy(),
      prisma.employee.findMany({
        where: { status: { in: ['ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD'] } },
        include: {
          salaries: {
            where: { isActive: true },
            take: 1,
            include: { components: { include: { component: true } } },
          },
        },
      }),
    ]);

    const runCode = `PR-${year}-${String(month).padStart(2, '0')}`;

    const run = await prisma.$transaction(async (tx) => {
      const createdRun = await tx.payrollRun.create({
        data: {
          runCode,
          month,
          year,
          periodStart,
          periodEnd,
          status: 'DRAFT',
          processedById: req.user.employeeId || null,
          notes,
        },
      });

      let totalGross = 0;
      let totalDeductions = 0;
      let totalNet = 0;
      let employeeCount = 0;

      for (const emp of employees) {
        const activeSalary = emp.salaries[0];
        if (!activeSalary) continue;

        const shiftInfo = await resolveEmployeeShift(emp.id, periodStart);
        const weekendDays = shiftInfo.weekendDaysOverride || policy?.weekendDays || [0, 6];
        const workCal = calculateWorkingDays({
          startDate: periodStart,
          endDate: periodEnd,
          weekendDays,
          holidays: policy?.holidays || [],
        });

        const [attendance, approvedLeaves] = await Promise.all([
          tx.attendanceRecord.findMany({
            where: { employeeId: emp.id, date: { gte: periodStart, lte: periodEnd } },
          }),
          tx.leaveRequest.findMany({
            where: {
              employeeId: emp.id,
              status: 'APPROVED',
              startDate: { lte: periodEnd },
              endDate: { gte: periodStart },
            },
            include: { leaveType: true },
          }),
        ]);

        const overtimeMinutes = attendance.reduce((sum, r) => sum + (r.overtimeMinutes || 0), 0);
        let paidLeaveDays = 0;
        let unpaidLeaveDays = 0;
        let overdrawnLeaveDays = 0;

        for (const lr of approvedLeaves) {
          if (!lr.leaveType.isPaid) {
            unpaidLeaveDays += lr.totalDays;
          } else {
            paidLeaveDays += lr.paidDays;
            overdrawnLeaveDays += lr.overdrawnDays;
          }
        }

        const presentDays = Math.max(0, workCal.workingDays - paidLeaveDays - unpaidLeaveDays - overdrawnLeaveDays);

        const calc = computePayslipBreakdown({
          baseSalary: activeSalary.baseSalary,
          components: activeSalary.components,
          workingDays: workCal.workingDays,
          presentDays,
          paidLeaveDays,
          unpaidLeaveDays,
          overdrawnLeaveDays,
          overtimeMinutes,
          workHoursPerDay: policy?.workHoursPerDay || 8,
          overtimeRateMultiplier: policy?.overtimeRateMultiplier || 1.5,
        });

        employeeCount += 1;
        totalGross += calc.grossEarnings;
        totalDeductions += calc.totalDeductions;
        totalNet += calc.netPay;

        await tx.payslip.create({
          data: {
            payrollRunId: createdRun.id,
            employeeId: emp.id,
            payslipNumber: `PS-${year}${String(month).padStart(2, '0')}-${String(employeeCount).padStart(3, '0')}`,
            ...calc,
            status: 'DRAFT',
          },
        });
      }

      return tx.payrollRun.update({
        where: { id: createdRun.id },
        data: {
          employeeCount,
          totalGross: round2(totalGross),
          totalDeductions: round2(totalDeductions),
          totalNet: round2(totalNet),
        },
        include: { payslips: { include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } } } },
      });
    });

    await recordAuditLog({
      req,
      action: 'PAYROLL_GENERATED',
      entityType: 'PayrollRun',
      entityId: run.id,
      summary: `Generated payroll run ${run.runCode} for ${run.employeeCount} employee(s) — Net: ${run.totalNet}.`,
    });

    res.status(201).json({ success: true, data: run });
  })
);

router.post(
  '/runs/:id/approve',
  requirePermission('payroll:manage'),
  asyncHandler(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
    if (!run) throw AppError.notFound('Payroll run not found');
    if (run.status !== 'DRAFT' && run.status !== 'PROCESSING') {
      throw AppError.badRequest(`Payroll run is already ${run.status}`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      await tx.payslip.updateMany({ where: { payrollRunId: run.id }, data: { status: 'FINALIZED' } });
      return tx.payrollRun.update({
        where: { id: run.id },
        data: { status: 'APPROVED', approvedById: req.user.employeeId || null, approvedAt: new Date() },
      });
    });
    await recordAuditLog({
      req,
      action: 'PAYROLL_APPROVED',
      entityType: 'PayrollRun',
      entityId: run.id,
      summary: `Approved payroll run ${run.runCode}.`,
    });
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/runs/:id/pay',
  requirePermission('payroll:manage'),
  asyncHandler(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
    if (!run) throw AppError.notFound('Payroll run not found');
    if (run.status !== 'APPROVED') {
      throw AppError.badRequest('Approve the payroll run before marking as paid');
    }
    const updated = await prisma.$transaction(async (tx) => {
      await tx.payslip.updateMany({ where: { payrollRunId: run.id }, data: { status: 'PAID' } });
      return tx.payrollRun.update({
        where: { id: run.id },
        data: { status: 'PAID', paidAt: new Date() },
      });
    });
    await recordAuditLog({
      req,
      action: 'PAYROLL_PAID',
      entityType: 'PayrollRun',
      entityId: run.id,
      summary: `Marked payroll run ${run.runCode} as PAID.`,
    });
    res.json({ success: true, data: updated });
  })
);

// Payslips (own or all)
router.get(
  '/payslips',
  requireAnyPermission('payroll:read_own', 'payroll:read_all'),
  asyncHandler(async (req, res) => {
    const canReadAll = hasPermission(req.user, 'payroll:read_all');
    const where = {};
    if (!canReadAll || req.query.scope === 'me') {
      if (!req.user.employeeId) return res.json({ success: true, data: [] });
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }

    const payslips = await prisma.payslip.findMany({
      where,
      orderBy: [{ payrollRun: { year: 'desc' } }, { payrollRun: { month: 'desc' } }],
      include: {
        payrollRun: { select: { runCode: true, month: true, year: true, status: true, paidAt: true } },
        employee: {
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
      },
    });
    res.json({ success: true, data: payslips });
  })
);

export default router;
