import { buildShiftWindow, isWeekendDay, isPublicHoliday, round2 } from './dates.js';

/**
 * Evaluate attendance metrics (late minutes, early exit, overtime, effective hours, status)
 * against the active CompanyPolicy (including IANA timezone), Shift definition, and PublicHoliday calendar.
 */
export function evaluateAttendance({
  date,
  clockIn,
  clockOut = null,
  shift,
  policy,
  holidays = [],
  weekendDaysOverride = null,
}) {
  const effectiveWeekends =
    Array.isArray(weekendDaysOverride) && weekendDaysOverride.length > 0
      ? weekendDaysOverride
      : policy?.weekendDays?.length
        ? policy.weekendDays
        : [0, 6];

  const timeZone = policy?.timezone || 'UTC';
  const isWeekend = isWeekendDay(date, effectiveWeekends);
  const isHoliday = isPublicHoliday(date, holidays);
  const breakMinutes = Number(shift?.breakMinutes ?? 60);
  const graceMinutes = Number(shift?.gracePeriodMinutes ?? policy?.defaultGraceMinutes ?? 15);
  const lateMarkThreshold = Number(
    policy?.lateMarkThresholdMinutes !== undefined && policy?.lateMarkThresholdMinutes !== null
      ? policy.lateMarkThresholdMinutes
      : (shift?.lateAfterMinutes ?? graceMinutes)
  );
  const earlyExitGrace = Number(shift?.earlyExitGraceMinutes ?? policy?.earlyExitThresholdMinutes ?? 15);
  const halfDayHours = Number(shift?.halfDayHours ?? policy?.halfDayHours ?? 4);
  const fullDayHours = Number(shift?.fullDayHours ?? policy?.workHoursPerDay ?? 8);
  const overtimeEnabled = policy?.overtimeEnabled ?? true;
  const overtimeMinMinutes = Number(policy?.overtimeMinMinutes ?? 30);

  const { scheduledStart, scheduledEnd } = buildShiftWindow(date, shift, timeZone);

  let lateMinutes = 0;
  let earlyExitMinutes = 0;
  let totalMinutes = 0;
  let effectiveMinutes = 0;
  let overtimeMinutes = 0;

  if (clockIn) {
    const inTime = new Date(clockIn);
    const diffIn = Math.round((inTime.getTime() - scheduledStart.getTime()) / 60000);
    if (!isWeekend && !isHoliday && diffIn > graceMinutes) {
      lateMinutes = diffIn;
    }

    if (clockOut) {
      const outTime = new Date(clockOut);
      totalMinutes = Math.max(0, Math.round((outTime.getTime() - inTime.getTime()) / 60000));
      effectiveMinutes = totalMinutes > breakMinutes ? totalMinutes - breakMinutes : totalMinutes;

      if (!isWeekend && !isHoliday) {
        const diffEarly = Math.round((scheduledEnd.getTime() - outTime.getTime()) / 60000);
        if (diffEarly > earlyExitGrace) {
          earlyExitMinutes = diffEarly;
        }
      }

      const fullDayMinutes = Math.round(fullDayHours * 60);
      if (overtimeEnabled) {
        const extra = effectiveMinutes - fullDayMinutes;
        if (extra >= overtimeMinMinutes) {
          overtimeMinutes = extra;
        }
        if (isWeekend || isHoliday) {
          overtimeMinutes = effectiveMinutes;
        }
      }
    }
  }

  const isLateMarked = lateMinutes > 0 && lateMinutes >= lateMarkThreshold;

  let status = 'ABSENT';
  if (!clockIn) {
    if (isHoliday) status = 'HOLIDAY';
    else if (isWeekend) status = 'WEEKEND';
    else status = 'ABSENT';
  } else if (isHoliday) {
    status = 'HOLIDAY';
  } else if (isWeekend) {
    status = 'WEEKEND';
  } else if (clockOut) {
    const effectiveHours = effectiveMinutes / 60;
    if (effectiveHours < halfDayHours) {
      status = 'HALF_DAY';
    } else if (isLateMarked) {
      status = 'LATE';
    } else {
      status = 'PRESENT';
    }
  } else {
    status = isLateMarked ? 'LATE' : 'PRESENT';
  }

  return {
    isWeekend,
    isHoliday,
    breakMinutes: clockIn ? breakMinutes : 0,
    totalMinutes,
    effectiveMinutes,
    lateMinutes,
    earlyExitMinutes,
    overtimeMinutes,
    status,
  };
}

/**
 * Compute authoritative leave balance figures including overdrawn leaves.
 */
export function computeLeaveBalance(quota, leaveType = null, policy = null) {
  const allocatedDays = Number(quota?.allocatedDays ?? 0);
  const carriedForwardDays = Number(quota?.carriedForwardDays ?? 0);
  const adjustmentDays = Number(quota?.adjustmentDays ?? 0);
  const usedDays = Number(quota?.usedDays ?? 0);
  const pendingDays = Number(quota?.pendingDays ?? 0);

  const totalEntitledDays = round2(allocatedDays + carriedForwardDays + adjustmentDays);
  const rawBalance = round2(totalEntitledDays - usedDays - pendingDays);
  const overdrawnDays = round2(Math.max(0, usedDays - totalEntitledDays));
  const projectedOverdrawnDays = round2(Math.max(0, usedDays + pendingDays - totalEntitledDays));

  const allowOverdraw = Boolean(
    (policy?.allowOverdrawnLeaves ?? true) && (leaveType?.allowOverdraw ?? false)
  );
  const maxOverdrawLimit = allowOverdraw
    ? Math.min(
        Number(leaveType?.maxOverdrawDays ?? policy?.maxOverdrawnDays ?? 0),
        Number(policy?.maxOverdrawnDays ?? leaveType?.maxOverdrawDays ?? 0)
      )
    : 0;

  return {
    allocatedDays,
    carriedForwardDays,
    adjustmentDays,
    totalEntitledDays,
    usedDays,
    pendingDays,
    availableDays: rawBalance,
    overdrawnDays,
    projectedOverdrawnDays,
    allowOverdraw,
    maxOverdrawDays: round2(maxOverdrawLimit),
    remainingOverdrawCapacity: allowOverdraw
      ? round2(Math.max(0, maxOverdrawLimit - projectedOverdrawnDays))
      : 0,
  };
}

/**
 * Validate whether a leave application of `requestedDays` fits within quota + overdraw policy.
 */
export function evaluateLeaveApplication({ balance, requestedDays, leaveType, policy }) {
  if (requestedDays <= 0) {
    return {
      allowed: false,
      paidDays: 0,
      overdrawnDays: 0,
      reason: 'Selected date range contains 0 working days (all weekends or public holidays).',
    };
  }

  if (leaveType && !leaveType.isPaid) {
    const allowedMax = Number(leaveType.maxOverdrawDays || 30);
    if (balance.usedDays + balance.pendingDays + requestedDays > allowedMax && allowedMax > 0) {
      return {
        allowed: false,
        paidDays: 0,
        overdrawnDays: 0,
        reason: `Exceeds maximum unpaid leave limit of ${allowedMax} days per year.`,
      };
    }
    return {
      allowed: true,
      paidDays: 0,
      overdrawnDays: round2(requestedDays),
      reason: null,
    };
  }

  const availableBefore = Math.max(0, balance.availableDays);
  const paidDays = round2(Math.min(requestedDays, availableBefore));
  const newOverdrawn = round2(Math.max(0, requestedDays - availableBefore));

  if (newOverdrawn > 0) {
    const policyAllows = policy?.allowOverdrawnLeaves ?? true;
    const typeAllows = leaveType?.allowOverdraw ?? false;
    if (!policyAllows || !typeAllows) {
      return {
        allowed: false,
        paidDays,
        overdrawnDays: newOverdrawn,
        reason: `Insufficient balance (${balance.availableDays} days available, ${requestedDays} requested). Overdrawn leave is not enabled for ${leaveType?.name || 'this leave type'}.`,
      };
    }

    const totalProjectedOverdrawn = round2(balance.projectedOverdrawnDays + newOverdrawn);
    if (totalProjectedOverdrawn > balance.maxOverdrawDays) {
      return {
        allowed: false,
        paidDays,
        overdrawnDays: newOverdrawn,
        reason: `Overdrawn limit exceeded: request would result in ${totalProjectedOverdrawn} overdrawn days (policy max: ${balance.maxOverdrawDays} days).`,
      };
    }
  }

  return {
    allowed: true,
    paidDays,
    overdrawnDays: newOverdrawn,
    reason: null,
  };
}

export const ALLOWED_LEAVE_TRANSITIONS = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
};

export function canTransitionLeaveStatus(fromStatus, toStatus) {
  return Boolean(ALLOWED_LEAVE_TRANSITIONS[fromStatus]?.includes(toStatus));
}

/**
 * Compute monthly payroll payslip breakdown integrating:
 * - Basic + percentage/fixed earning & deduction components (prorated for mid-month joiners/exits!)
 * - Attendance overtime pay (using policy multiplier)
 * - Unpaid leave (LOP) + unexcused ABSENT / HALF_DAY deduction
 * - Overdrawn leave deduction
 * - Optional asset damage/loss recovery fee
 */
export function computeApprovedOvertimePay(approvedRequests = [], hourlyRate = 0, fallbackMultiplier = 1.5) {
  let approvedMinutes = 0;
  let totalPay = 0;
  for (const ot of approvedRequests) {
    if (ot.status !== 'APPROVED') continue;
    const mins = Number(ot.approvedMinutes > 0 ? ot.approvedMinutes : ot.overtimeMinutes || 0);
    if (mins <= 0) continue;
    const mult = Number(ot.rateMultiplier || fallbackMultiplier || 1.5);
    approvedMinutes += mins;
    totalPay += (mins / 60) * Number(hourlyRate || 0) * mult;
  }
  return { approvedMinutes: Math.round(approvedMinutes), overtimePay: round2(totalPay) };
}

export function computePayslipBreakdown({
  baseSalary,
  components = [],
  workingDays,
  presentDays,
  activeWorkingDays = null,
  paidLeaveDays = 0,
  unpaidLeaveDays = 0,
  absentDays = 0,
  overdrawnLeaveDays = 0,
  overtimeMinutes = 0,
  overtimePayOverride = null,
  variablePayTotal = 0,
  reimbursementTotal = 0,
  loanDeduction = 0,
  indiaStatutory = null,
  assetDamageFee = 0,
  workHoursPerDay = 8,
  overtimeRateMultiplier = 1.5,
}) {
  const safeBase = Number(baseSalary || 0);
  const safeWorkingDays = Math.max(1, Number(workingDays || 22));
  const effectiveActive = activeWorkingDays === null ? safeWorkingDays : Math.min(safeWorkingDays, Math.max(0, Number(activeWorkingDays)));
  const prorationRatio = effectiveActive / safeWorkingDays;
  const proratedBase = round2(safeBase * prorationRatio);

  const dailyRate = safeBase / safeWorkingDays;
  const hourlyRate = dailyRate / Math.max(1, Number(workHoursPerDay || 8));

  const earningsBreakdown = [
    {
      name: prorationRatio < 1 ? `Basic Salary (prorated ${effectiveActive}/${safeWorkingDays}d)` : 'Basic Salary',
      code: 'BASIC',
      amount: proratedBase,
    },
  ];
  const deductionsBreakdown = [];

  let grossEarnings = proratedBase;
  let totalDeductions = 0;

  for (const item of components) {
    const comp = item.component || item;
    const val = Number(item.value ?? comp.defaultValue ?? 0);
    const amount = round2(
      comp.calculationType === 'PERCENT_OF_BASIC'
        ? (proratedBase * val) / 100
        : val * prorationRatio
    );

    if (comp.type === 'EARNING') {
      earningsBreakdown.push({ name: comp.name, code: comp.code, amount });
      grossEarnings += amount;
    } else {
      deductionsBreakdown.push({ name: comp.name, code: comp.code, amount });
      totalDeductions += amount;
    }
  }

  const overtimePay =
    overtimePayOverride !== null
      ? round2(Math.max(0, Number(overtimePayOverride)))
      : overtimeMinutes > 0
        ? round2((overtimeMinutes / 60) * hourlyRate * Number(overtimeRateMultiplier || 1.5))
        : 0;
  if (overtimePay > 0) {
    earningsBreakdown.push({ name: 'Overtime Pay', code: 'OT', amount: overtimePay });
    grossEarnings += overtimePay;
  }

  const safeVariablePay = round2(Math.max(0, Number(variablePayTotal || 0)));
  if (safeVariablePay > 0) {
    earningsBreakdown.push({ name: 'Variable Pay / Bonus / Arrears', code: 'VAR_PAY', amount: safeVariablePay });
    grossEarnings += safeVariablePay;
  }

  const safeReimbursement = round2(Math.max(0, Number(reimbursementTotal || 0)));
  if (safeReimbursement > 0) {
    earningsBreakdown.push({ name: 'Expense Reimbursements', code: 'REIMB', amount: safeReimbursement });
    grossEarnings += safeReimbursement;
  }

  const totalLopDays = round2(Number(unpaidLeaveDays || 0) + Number(absentDays || 0));
  const lopDeduction = totalLopDays > 0 ? round2(totalLopDays * dailyRate) : 0;
  if (lopDeduction > 0) {
    deductionsBreakdown.push({
      name: absentDays > 0 ? `LOP (${unpaidLeaveDays}d unpaid + ${absentDays}d absent)` : 'Unpaid Leave (LOP)',
      code: 'LOP',
      amount: lopDeduction,
    });
    totalDeductions += lopDeduction;
  }

  const overdrawnLeaveDeduction =
    overdrawnLeaveDays > 0 ? round2(overdrawnLeaveDays * dailyRate) : 0;
  if (overdrawnLeaveDeduction > 0) {
    deductionsBreakdown.push({
      name: 'Overdrawn Leave Deduction',
      code: 'OVERDRAW',
      amount: overdrawnLeaveDeduction,
    });
    totalDeductions += overdrawnLeaveDeduction;
  }

  const safeDamageFee = round2(Math.max(0, Number(assetDamageFee || 0)));
  if (safeDamageFee > 0) {
    deductionsBreakdown.push({
      name: 'Asset Damage / Loss Recovery',
      code: 'ASSET_FEE',
      amount: safeDamageFee,
    });
    totalDeductions += safeDamageFee;
  }

  const safeLoanDeduction = round2(Math.max(0, Number(loanDeduction || 0)));
  if (safeLoanDeduction > 0) {
    deductionsBreakdown.push({
      name: 'Loan / Advance Recovery',
      code: 'LOAN_EMI',
      amount: safeLoanDeduction,
    });
    totalDeductions += safeLoanDeduction;
  }

  let epfEmployee = 0;
  let esiEmployee = 0;
  let professionalTax = 0;
  let tdsDeduction = 0;
  let statutoryBreakdown = null;
  let employerContributions = null;

  if (indiaStatutory) {
    epfEmployee = round2(indiaStatutory.epfEmployee || 0);
    esiEmployee = round2(indiaStatutory.esiEmployee || 0);
    professionalTax = round2(indiaStatutory.professionalTax || 0);
    tdsDeduction = round2(indiaStatutory.monthlyTds || 0);
    if (epfEmployee > 0) {
      deductionsBreakdown.push({ name: 'Employee PF (EPF)', code: 'EPF', amount: epfEmployee });
      totalDeductions += epfEmployee;
    }
    if (esiEmployee > 0) {
      deductionsBreakdown.push({ name: 'Employee ESI', code: 'ESI', amount: esiEmployee });
      totalDeductions += esiEmployee;
    }
    if (professionalTax > 0) {
      deductionsBreakdown.push({ name: `Professional Tax (${indiaStatutory.state})`, code: 'PT', amount: professionalTax });
      totalDeductions += professionalTax;
    }
    if (tdsDeduction > 0) {
      deductionsBreakdown.push({ name: `Income Tax TDS (${indiaStatutory.regime})`, code: 'TDS', amount: tdsDeduction });
      totalDeductions += tdsDeduction;
    }
    statutoryBreakdown = indiaStatutory;
    employerContributions = {
      'Employer PF (EPF)': round2(indiaStatutory.epfEmployer || 0),
      'Employer ESI': round2(indiaStatutory.esiEmployer || 0),
    };
  }

  grossEarnings = round2(grossEarnings);
  totalDeductions = round2(totalDeductions);
  const netPay = round2(Math.max(0, grossEarnings - totalDeductions));

  return {
    workingDays: round2(workingDays),
    presentDays: round2(presentDays),
    paidLeaveDays: round2(paidLeaveDays),
    unpaidLeaveDays: round2(totalLopDays),
    overdrawnLeaveDays: round2(overdrawnLeaveDays),
    overtimeMinutes: Math.round(overtimeMinutes),
    baseSalary: proratedBase,
    earningsBreakdown,
    deductionsBreakdown,
    grossEarnings,
    overtimePay,
    variablePayTotal: safeVariablePay,
    reimbursementTotal: safeReimbursement,
    lopDeduction,
    overdrawnLeaveDeduction,
    loanDeduction: safeLoanDeduction,
    epfEmployee,
    esiEmployee,
    professionalTax,
    tdsDeduction,
    ...(statutoryBreakdown ? { statutoryBreakdown, employerContributions } : {}),
    totalDeductions,
    netPay,
  };
}
