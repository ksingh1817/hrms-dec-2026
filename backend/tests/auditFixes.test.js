import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShiftWindow,
  calculateClippedWorkingDays,
  getLeaveYearRange,
  isValidHttpUrl,
  toDateOnlyInTimezone,
} from '../src/utils/dates.js';
import { computePayslipBreakdown } from '../src/utils/domainLogic.js';
import { assertNotSelfAction, sanitizeEmployee } from '../src/utils/scoping.js';

describe('audit P0/P1 regression tests', () => {
  it('clips cross-month and cross-year leaves strictly to the target window', () => {
    // Mon Nov 23, 2026 to Fri Dec 4, 2026 (10 working days across Nov/Dec)
    const novDays = calculateClippedWorkingDays({
      startDate: '2026-11-23',
      endDate: '2026-12-04',
      windowStart: '2026-11-01',
      windowEnd: '2026-11-30',
      weekendDays: [0, 6],
    });
    const decDays = calculateClippedWorkingDays({
      startDate: '2026-11-23',
      endDate: '2026-12-04',
      windowStart: '2026-12-01',
      windowEnd: '2026-12-31',
      weekendDays: [0, 6],
    });
    assert.equal(novDays, 6); // Nov 23-27 (5) + Nov 30 (1)
    assert.equal(decDays, 4); // Dec 1-4 (4)
    assert.equal(novDays + decDays, 10);
  });

  it('computes non-January fiscal leave year range accurately', () => {
    const { start, end } = getLeaveYearRange(2026, 4); // April 2026 - March 2027
    assert.equal(start.toISOString().slice(0, 10), '2026-04-01');
    assert.equal(end.toISOString().slice(0, 10), '2027-03-31');
  });

  it('converts shift window correctly for IANA timezone (Asia/Kolkata +05:30)', () => {
    const win = buildShiftWindow('2026-12-28', { startTime: '09:00', endTime: '18:00', isOvernight: false }, 'Asia/Kolkata');
    // 09:00 IST = 03:30 UTC, 18:00 IST = 12:30 UTC
    assert.equal(win.scheduledStart.toISOString(), '2026-12-28T03:30:00.000Z');
    assert.equal(win.scheduledEnd.toISOString(), '2026-12-28T12:30:00.000Z');

    const localDate = toDateOnlyInTimezone('2026-12-28T20:00:00.000Z', 'Asia/Kolkata');
    // 20:00 UTC on Dec 28 = 01:30 IST on Dec 29
    assert.equal(localDate.toISOString().slice(0, 10), '2026-12-29');
  });

  it('prorates mid-month joiners, deducts absent days and asset damage fees in payroll', () => {
    const res = computePayslipBreakdown({
      baseSalary: 4000, // daily = $200 at 20 working days
      components: [
        { value: 200, component: { name: 'Meal', code: 'MEAL', type: 'EARNING', calculationType: 'FIXED' } },
      ],
      workingDays: 20,
      activeWorkingDays: 10, // joined halfway -> prorated base = 2000, meal = 100
      presentDays: 9,
      absentDays: 1, // $200 LOP
      assetDamageFee: 150,
    });
    assert.equal(res.baseSalary, 2000);
    assert.equal(res.grossEarnings, 2100);
    assert.equal(res.lopDeduction, 200);
    assert.equal(res.totalDeductions, 350); // 200 LOP + 150 asset fee
    assert.equal(res.netPay, 1750);
  });

  it('blocks self-approval for non-super-admin users', () => {
    assert.throws(
      () => assertNotSelfAction({ employeeId: 'emp-1', isSuperAdmin: false }, 'emp-1', 'approve'),
      /cannot approve your own/i
    );
    assert.doesNotThrow(() => assertNotSelfAction({ employeeId: 'emp-1', isSuperAdmin: false }, 'emp-2', 'approve'));
    assert.doesNotThrow(() => assertNotSelfAction({ employeeId: 'emp-1', isSuperAdmin: true }, 'emp-1', 'approve'));
  });

  it('strips sensitive PII and compensation fields from employees without sensitive permission', () => {
    const raw = {
      id: 'e1',
      firstName: 'Aarav',
      bankName: 'Secret Bank',
      bankAccountNumber: '123456',
      taxId: 'TAX-99',
      address: '123 Main St',
      salaries: [{ baseSalary: 5000 }],
    };
    const forColleague = sanitizeEmployee(raw, { employeeId: 'e2', permissions: ['employees:read'], isSuperAdmin: false });
    assert.equal(forColleague.bankAccountNumber, undefined);
    assert.equal(forColleague.taxId, undefined);
    assert.equal(forColleague.salaries, undefined);
    assert.equal(forColleague.firstName, 'Aarav');

    const forSelf = sanitizeEmployee(raw, { employeeId: 'e1', permissions: ['employees:read'], isSuperAdmin: false });
    assert.equal(forSelf.bankAccountNumber, '123456');

    const forHr = sanitizeEmployee(raw, { employeeId: 'e9', permissions: ['employees:read_sensitive'], isSuperAdmin: false });
    assert.equal(forHr.taxId, 'TAX-99');
  });

  it('rejects javascript: and malformed URLs', () => {
    assert.equal(isValidHttpUrl('https://example.com/doc.pdf'), true);
    assert.equal(isValidHttpUrl('http://localhost:5000/file'), true);
    assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
    assert.equal(isValidHttpUrl('data:text/html,<script>'), false);
  });
});
