import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSoftDeleteWhere, restoreData, softDeleteData } from '../src/utils/softDelete.js';
import { computePayrollPeriod, formatIsoDate, getLeaveYearForDate } from '../src/utils/dates.js';
import { evaluateAttendance } from '../src/utils/domainLogic.js';
import { sanitizeEmployee } from '../src/utils/scoping.js';

test('Sec 4 & 5 & 7: Batch 2 Prisma migration drops unique employeeId constraints and backfills employment cycles', () => {
  const path = fileURLToPath(
    new URL('../prisma/migrations/20270102100000_batch2_core_lifecycle_policies/migration.sql', import.meta.url)
  );
  assert.equal(fs.existsSync(path), true);
  const bytes = fs.readFileSync(path);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'Must not contain UTF-8 BOM');
  const sql = bytes.toString('utf8');

  assert.match(sql, /DROP INDEX "onboarding_plans_employeeId_key"/);
  assert.match(sql, /DROP INDEX "offboarding_cases_employeeId_key"/);
  assert.match(sql, /CREATE TABLE "employment_cycles"/);
  assert.match(sql, /CREATE TABLE "optional_holiday_selections"/);
  assert.match(sql, /INSERT INTO "employment_cycles"/);
  assert.match(sql, /ADD COLUMN\s+"deletedAt"/);
});

test('Sec 5: soft delete helpers enforce default exclusion and admin archive filtering', () => {
  assert.deepEqual(buildSoftDeleteWhere({}, false), { deletedAt: null });
  assert.deepEqual(buildSoftDeleteWhere({ archived: 'true' }, false), { deletedAt: null });
  assert.deepEqual(buildSoftDeleteWhere({ archived: 'true' }, true), { deletedAt: { not: null } });
  assert.deepEqual(buildSoftDeleteWhere({ includeDeleted: 'true' }, true), {});

  const del = softDeleteData('user-1');
  assert.ok(del.deletedAt instanceof Date);
  assert.equal(del.deletedById, 'user-1');
  assert.deepEqual(restoreData(), { deletedAt: null, deletedById: null });
});

test('Sec 7: sanitizeEmployee strips plural offboardingCases for unauthorized viewers', () => {
  const emp = {
    id: 'e1',
    firstName: 'Ada',
    bankAccountNumber: '9999',
    offboardingCases: [{ id: 'oc1', reason: 'confidential' }],
  };
  const sanitized = sanitizeEmployee(emp, { employeeId: 'e2', permissions: ['employees:read'] });
  assert.equal(sanitized.offboardingCases, undefined);
  assert.equal(sanitized.bankAccountNumber, undefined);
  assert.equal(sanitized.firstName, 'Ada');
});

test('Sec 16: getLeaveYearForDate honors non-January fiscal leave years (April start)', () => {
  assert.equal(getLeaveYearForDate('2026-03-31', 4), 2025);
  assert.equal(getLeaveYearForDate('2026-04-01', 4), 2026);
  assert.equal(getLeaveYearForDate('2026-01-15', 1), 2026);
});

test('Sec 16: computePayrollPeriod resolves cutoffDate and rollover payDate correctly', () => {
  const p = computePayrollPeriod(11, 2026, { payrollCutoffDay: 25, payrollPayDay: 1 });
  assert.equal(formatIsoDate(p.cutoffDate), '2026-11-25');
  assert.equal(formatIsoDate(p.payDate), '2026-12-01');

  const sameMonth = computePayrollPeriod(11, 2026, { payrollCutoffDay: 20, payrollPayDay: 28 });
  assert.equal(formatIsoDate(sameMonth.cutoffDate), '2026-11-20');
  assert.equal(formatIsoDate(sameMonth.payDate), '2026-11-28');
});

test('Sec 16: evaluateAttendance honors lateMarkThresholdMinutes separately from gracePeriodMinutes', () => {
  const shift = {
    startTime: '09:00',
    endTime: '18:00',
    isOvernight: false,
    breakMinutes: 60,
    gracePeriodMinutes: 10,
    earlyExitGraceMinutes: 15,
    halfDayHours: 4,
    fullDayHours: 8,
  };
  const policy = {
    weekendDays: [0, 6],
    lateMarkThresholdMinutes: 25,
    overtimeEnabled: false,
  };

  // Arrived 20 mins after start: past 10m grace (records lateMinutes=20) but under 25m threshold -> stays PRESENT
  const underThreshold = evaluateAttendance({
    date: '2026-12-28',
    clockIn: '2026-12-28T09:20:00.000Z',
    clockOut: '2026-12-28T18:00:00.000Z',
    shift,
    policy,
  });
  assert.equal(underThreshold.lateMinutes, 20);
  assert.equal(underThreshold.status, 'PRESENT');

  // Arrived 30 mins after start: >= 25m threshold -> marked LATE
  const overThreshold = evaluateAttendance({
    date: '2026-12-28',
    clockIn: '2026-12-28T09:30:00.000Z',
    clockOut: '2026-12-28T18:00:00.000Z',
    shift,
    policy,
  });
  assert.equal(overThreshold.lateMinutes, 30);
  assert.equal(overThreshold.status, 'LATE');
});
