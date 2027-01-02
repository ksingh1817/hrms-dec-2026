import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { escapeHtml, renderEmailTemplate } from '../src/services/emailTemplates.js';
import { computeApprovedOvertimePay, computePayslipBreakdown } from '../src/utils/domainLogic.js';

test('Sec 10 & 13: Batch 3 Prisma migration contains only incremental email and overtime DDL without BOM', () => {
  const path = fileURLToPath(
    new URL('../prisma/migrations/20270102120000_batch3_email_overtime/migration.sql', import.meta.url)
  );
  assert.equal(fs.existsSync(path), true);
  const bytes = fs.readFileSync(path);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const sql = bytes.toString('utf8');

  assert.match(sql, /CREATE TABLE "email_delivery_logs"/);
  assert.match(sql, /CREATE TABLE "overtime_requests"/);
  assert.match(sql, /overtimeRequireHrApproval/);
  assert.match(sql, /overtimeWeekendMultiplier/);
  // Must NOT re-include Batch 2 tables
  assert.doesNotMatch(sql, /CREATE TABLE "employment_cycles"/);
  assert.doesNotMatch(sql, /DROP INDEX "onboarding_plans_employeeId_key"/);
});

test('Sec 10: email templates escape HTML injection and omit salary amounts from payslip notices', () => {
  assert.equal(escapeHtml('<script>alert("xss")</script>'), '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');

  const leaveTpl = renderEmailTemplate('leave_applied', {
    recipientName: '<b>Manager</b>',
    employeeName: '<script>evil()</script>',
    leaveTypeName: 'Annual Leave',
    requestNumber: 'LR-2026-0001',
    totalDays: 2,
    startDate: '2026-12-10',
    endDate: '2026-12-11',
    appUrl: 'https://app.example.com',
  });
  assert.doesNotMatch(leaveTpl.html, /<script>/i);
  assert.match(leaveTpl.html, /&lt;script&gt;/);
  assert.match(leaveTpl.text, /LR-2026-0001/);

  const payslipTpl = renderEmailTemplate('payslip_published', {
    recipientName: 'Priya',
    periodLabel: '12/2026',
    runCode: 'PR-2026-12',
    netPay: 99999,
    appUrl: 'https://app.example.com',
  });
  assert.doesNotMatch(payslipTpl.html, /99999/);
  assert.doesNotMatch(payslipTpl.text, /99999/);
  assert.match(payslipTpl.subject, /12\/2026/);
});

test('Sec 13: computeApprovedOvertimePay excludes unapproved OT and applies weekend multipliers', () => {
  const requests = [
    { status: 'PENDING', overtimeMinutes: 120, rateMultiplier: 1.5 },
    { status: 'MANAGER_APPROVED', overtimeMinutes: 60, rateMultiplier: 1.5 },
    { status: 'REJECTED', overtimeMinutes: 90, rateMultiplier: 2.0 },
    { status: 'APPROVED', overtimeMinutes: 120, approvedMinutes: 60, rateMultiplier: 1.5 }, // 1h * 10 * 1.5 = 15
    { status: 'APPROVED', overtimeMinutes: 120, approvedMinutes: 120, rateMultiplier: 2.0 }, // 2h * 10 * 2.0 = 40
  ];
  const res = computeApprovedOvertimePay(requests, 10, 1.5);
  assert.equal(res.approvedMinutes, 180);
  assert.equal(res.overtimePay, 55);

  // When fed into computePayslipBreakdown, override value is honored cleanly
  const slip = computePayslipBreakdown({
    baseSalary: 1600,
    workingDays: 20,
    presentDays: 20,
    overtimeMinutes: res.approvedMinutes,
    overtimePayOverride: res.overtimePay,
    workHoursPerDay: 8,
  });
  assert.equal(slip.overtimePay, 55);
  assert.equal(slip.grossEarnings, 1655);
  assert.equal(slip.netPay, 1655);

  // Zero approved OT yields zero OT pay even if caller passes unapproved minutes
  const zeroSlip = computePayslipBreakdown({
    baseSalary: 1600,
    workingDays: 20,
    presentDays: 20,
    overtimeMinutes: 0,
    overtimePayOverride: 0,
    workHoursPerDay: 8,
  });
  assert.equal(zeroSlip.overtimePay, 0);
  assert.equal(zeroSlip.netPay, 1600);
});
