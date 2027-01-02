import { prisma } from '../config/prisma.js';
import { toUtcDateOnly } from './dates.js';

export async function getActivePolicy() {
  let policy = await prisma.companyPolicy.findFirst({
    where: { isDefault: true },
    include: { holidays: { orderBy: { date: 'asc' } } },
  });
  if (!policy) {
    policy = await prisma.companyPolicy.findFirst({
      orderBy: { createdAt: 'asc' },
      include: { holidays: { orderBy: { date: 'asc' } } },
    });
  }
  return policy;
}

/**
 * Resolve effective shift and weekend days for an employee on a specific UTC date.
 */
export async function resolveEmployeeShift(employeeId, date) {
  const target = toUtcDateOnly(date);

  const assignment = await prisma.shiftAssignment.findFirst({
    where: {
      employeeId,
      effectiveFrom: { lte: target },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: target } }],
    },
    orderBy: { effectiveFrom: 'desc' },
    include: { shift: true },
  });

  if (assignment) {
    return {
      shift: assignment.shift,
      assignment,
      weekendDaysOverride:
        Array.isArray(assignment.customWeekendDays) && assignment.customWeekendDays.length > 0
          ? assignment.customWeekendDays
          : null,
    };
  }

  const defaultShift = await prisma.shift.findFirst({
    where: { isDefault: true, isActive: true },
  });
  const fallbackShift = defaultShift || (await prisma.shift.findFirst({ where: { isActive: true } }));

  return {
    shift: fallbackShift,
    assignment: null,
    weekendDaysOverride: null,
  };
}

/**
 * Ensure a LeaveQuota record exists for employee + leaveType + year.
 */
export async function ensureLeaveQuota(employeeId, leaveType, year, client = prisma) {
  return client.leaveQuota.upsert({
    where: {
      employeeId_leaveTypeId_year: {
        employeeId,
        leaveTypeId: leaveType.id,
        year,
      },
    },
    update: {},
    create: {
      employeeId,
      leaveTypeId: leaveType.id,
      year,
      allocatedDays: leaveType.defaultAnnualQuota,
      carriedForwardDays: 0,
      adjustmentDays: 0,
      usedDays: 0,
      pendingDays: 0,
      overdrawnDays: 0,
    },
  });
}

/**
 * Merge mandatory holidays with optional holidays explicitly opted-in by this employee.
 * Opted-in optional holidays are surfaced with `isOptional: false` so working-day and attendance checks honor them.
 */
export async function getEmployeeEffectiveHolidays(employeeId, policy, year = null) {
  const baseHolidays = policy?.holidays || [];
  if (!employeeId || baseHolidays.length === 0) return baseHolidays;

  const where = { employeeId };
  if (year) where.year = Number(year);
  const selections = await prisma.optionalHolidaySelection.findMany({
    where,
    select: { holidayId: true },
  });
  if (selections.length === 0) return baseHolidays;

  const selectedIds = new Set(selections.map((s) => s.holidayId));
  return baseHolidays.map((h) => (h.isOptional && selectedIds.has(h.id) ? { ...h, isOptional: false, isOptedIn: true } : h));
}

/**
 * Ensure an active EmploymentCycle row exists for an employee and return it.
 */
export async function ensureActiveEmploymentCycle(employee, client = prisma) {
  const active = await client.employmentCycle.findFirst({
    where: { employeeId: employee.id, status: 'ACTIVE' },
    orderBy: { cycleNumber: 'desc' },
  });
  if (active) return active;

  const last = await client.employmentCycle.findFirst({
    where: { employeeId: employee.id },
    orderBy: { cycleNumber: 'desc' },
  });
  return client.employmentCycle.create({
    data: {
      employeeId: employee.id,
      cycleNumber: (last?.cycleNumber || 0) + 1,
      employmentType: employee.employmentType || 'FULL_TIME',
      joinDate: employee.joinDate || toUtcDateOnly(new Date()),
      status: 'ACTIVE',
      rehireEligible: true,
    },
  });
}

/**
 * Initialize annual quotas for an employee across all active leave types.
 */
export async function initializeEmployeeLeaveQuotas(employeeId, year = new Date().getUTCFullYear(), client = prisma) {
  const leaveTypes = await client.leaveType.findMany({ where: { isActive: true } });
  const results = [];
  for (const lt of leaveTypes) {
    const quota = await ensureLeaveQuota(employeeId, lt, year, client);
    results.push(quota);
  }
  return results;
}
