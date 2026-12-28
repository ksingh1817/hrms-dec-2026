import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionLeaveStatus,
  computeLeaveBalance,
  computePayslipBreakdown,
  evaluateAttendance,
  evaluateLeaveApplication,
} from '../src/utils/domainLogic.js';

describe('attendance evaluation engine', () => {
  const shift = {
    startTime: '09:00',
    endTime: '18:00',
    isOvernight: false,
    breakMinutes: 60,
    gracePeriodMinutes: 15,
    earlyExitGraceMinutes: 15,
    halfDayHours: 4,
    fullDayHours: 8,
  };
  const policy = {
    weekendDays: [0, 6],
    overtimeEnabled: true,
    overtimeMinMinutes: 30,
  };

  it('marks on-time full day as PRESENT with zero late/OT', () => {
    const res = evaluateAttendance({
      date: '2026-12-28',
      clockIn: '2026-12-28T09:10:00.000Z',
      clockOut: '2026-12-28T18:10:00.000Z',
      shift,
      policy,
    });
    assert.equal(res.status, 'PRESENT');
    assert.equal(res.lateMinutes, 0);
    assert.equal(res.effectiveMinutes, 480);
    assert.equal(res.overtimeMinutes, 0);
  });

  it('marks clock-in after grace period as LATE and captures overtime', () => {
    const res = evaluateAttendance({
      date: '2026-12-28',
      clockIn: '2026-12-28T09:30:00.000Z',
      clockOut: '2026-12-28T19:30:00.000Z',
      shift,
      policy,
    });
    assert.equal(res.status, 'LATE');
    assert.equal(res.lateMinutes, 30);
    assert.equal(res.effectiveMinutes, 540);
    assert.equal(res.overtimeMinutes, 60);
  });

  it('marks short shift below halfDayHours as HALF_DAY', () => {
    const res = evaluateAttendance({
      date: '2026-12-28',
      clockIn: '2026-12-28T09:00:00.000Z',
      clockOut: '2026-12-28T12:30:00.000Z',
      shift,
      policy,
    });
    assert.equal(res.status, 'HALF_DAY');
    assert.equal(res.effectiveMinutes, 150);
  });

  it('respects employee custom weekend override (Fri/Sat)', () => {
    const res = evaluateAttendance({
      date: '2026-12-25', // Friday
      clockIn: '2026-12-25T10:00:00.000Z',
      clockOut: '2026-12-25T14:00:00.000Z',
      shift,
      policy,
      weekendDaysOverride: [5, 6],
    });
    assert.equal(res.isWeekend, true);
    assert.equal(res.status, 'WEEKEND');
    assert.equal(res.overtimeMinutes, 180);
  });
});

describe('leave balance & overdrawn leave engine', () => {
  const policy = { allowOverdrawnLeaves: true, maxOverdrawnDays: 5 };
  const annualType = { name: 'Annual Leave', isPaid: true, allowOverdraw: true, maxOverdrawDays: 5 };
  const casualType = { name: 'Casual Leave', isPaid: true, allowOverdraw: false, maxOverdrawDays: 0 };

  it('computes available balance and overdrawn days correctly', () => {
    const bal = computeLeaveBalance(
      { allocatedDays: 18, carriedForwardDays: 2, adjustmentDays: 0, usedDays: 22.5, pendingDays: 1 },
      annualType,
      policy
    );
    assert.equal(bal.totalEntitledDays, 20);
    assert.equal(bal.availableDays, -3.5);
    assert.equal(bal.overdrawnDays, 2.5);
    assert.equal(bal.projectedOverdrawnDays, 3.5);
    assert.equal(bal.remainingOverdrawCapacity, 1.5);
  });

  it('allows overdrawn application within policy cap and splits paid vs overdrawn', () => {
    const bal = computeLeaveBalance(
      { allocatedDays: 10, carriedForwardDays: 0, adjustmentDays: 0, usedDays: 8, pendingDays: 0 },
      annualType,
      policy
    );
    const check = evaluateLeaveApplication({
      balance: bal,
      requestedDays: 5,
      leaveType: annualType,
      policy,
    });
    assert.equal(check.allowed, true);
    assert.equal(check.paidDays, 2);
    assert.equal(check.overdrawnDays, 3);
  });

  it('blocks overdrawn application when leave type disallows overdraw', () => {
    const bal = computeLeaveBalance(
      { allocatedDays: 6, carriedForwardDays: 0, adjustmentDays: 0, usedDays: 5, pendingDays: 0 },
      casualType,
      policy
    );
    const check = evaluateLeaveApplication({
      balance: bal,
      requestedDays: 2,
      leaveType: casualType,
      policy,
    });
    assert.equal(check.allowed, false);
  });

  it('blocks overdrawn application exceeding maxOverdrawDays', () => {
    const bal = computeLeaveBalance(
      { allocatedDays: 10, carriedForwardDays: 0, adjustmentDays: 0, usedDays: 12, pendingDays: 0 },
      annualType,
      policy
    );
    const check = evaluateLeaveApplication({
      balance: bal,
      requestedDays: 4,
      leaveType: annualType,
      policy,
    });
    assert.equal(check.allowed, false);
    assert.match(check.reason, /limit exceeded/i);
  });

  it('enforces valid leave workflow status transitions', () => {
    assert.equal(canTransitionLeaveStatus('PENDING', 'APPROVED'), true);
    assert.equal(canTransitionLeaveStatus('PENDING', 'REJECTED'), true);
    assert.equal(canTransitionLeaveStatus('PENDING', 'CANCELLED'), true);
    assert.equal(canTransitionLeaveStatus('APPROVED', 'CANCELLED'), true);
    assert.equal(canTransitionLeaveStatus('REJECTED', 'APPROVED'), false);
    assert.equal(canTransitionLeaveStatus('CANCELLED', 'APPROVED'), false);
  });
});

describe('payroll calculation engine', () => {
  it('computes earnings, deductions, overtime, LOP, and overdrawn leave deductions', () => {
    const res = computePayslipBreakdown({
      baseSalary: 4400, // daily rate at 22 working days = $200, hourly = $25
      components: [
        { value: 30, component: { name: 'HRA', code: 'HRA', type: 'EARNING', calculationType: 'PERCENT_OF_BASIC' } },
        { value: 200, component: { name: 'Meal', code: 'MEAL', type: 'EARNING', calculationType: 'FIXED' } },
        { value: 10, component: { name: 'Tax', code: 'TAX', type: 'DEDUCTION', calculationType: 'PERCENT_OF_BASIC' } },
      ],
      workingDays: 22,
      presentDays: 19,
      unpaidLeaveDays: 1,
      overdrawnLeaveDays: 2,
      overtimeMinutes: 120, // 2h * $25 * 1.5 = $75
      workHoursPerDay: 8,
      overtimeRateMultiplier: 1.5,
    });

    assert.equal(res.grossEarnings, 5995); // 4400 + 1320 + 200 + 75
    assert.equal(res.overtimePay, 75);
    assert.equal(res.lopDeduction, 200);
    assert.equal(res.overdrawnLeaveDeduction, 400);
    assert.equal(res.totalDeductions, 1040); // 440 + 200 + 400
    assert.equal(res.netPay, 4955);
  });
});
