import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateUploadFile } from '../src/services/storageService.js';
import { generateHrLetterPdf, generatePayslipPdf } from '../src/services/pdfService.js';
import { DEFAULT_INDIA_TAX_CONFIG_FY2627, calculateIndiaStatutory, calculateProfessionalTax } from '../src/services/indiaPayrollEngine.js';
import { computePayslipBreakdown } from '../src/utils/domainLogic.js';

test('Sec 8, 12, 14, 15: Batch 4 Prisma migration creates all required tables without BOM', () => {
  const path = fileURLToPath(
    new URL('../prisma/migrations/20270102140000_batch4_files_pdf_finance_india_tax/migration.sql', import.meta.url)
  );
  assert.equal(fs.existsSync(path), true);
  const bytes = fs.readFileSync(path);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const sql = bytes.toString('utf8');

  for (const tbl of [
    'file_assets',
    'generated_documents',
    'variable_pay_items',
    'expense_categories',
    'expense_claims',
    'employee_loans',
    'loan_repayments',
    'bank_export_batches',
    'india_tax_configs',
    'employee_tax_profiles',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE "${tbl}"`), `Missing ${tbl} table in Batch 4 migration`);
  }
});

test('Sec 8: validateUploadFile accepts allowed MIME types and rejects executables/oversized images', () => {
  assert.equal(validateUploadFile({ mimeType: 'application/pdf', bytes: 2048 }), 'raw');
  assert.equal(validateUploadFile({ mimeType: 'image/png', bytes: 1024 }), 'image');
  assert.throws(() => validateUploadFile({ mimeType: 'application/x-msdownload', bytes: 500 }), /Unsupported file type/);
  assert.throws(() => validateUploadFile({ mimeType: 'image/jpeg', bytes: 6 * 1024 * 1024 }), /5 MB/);
});

test('Sec 15: pdfService generates valid PDF buffers for payslips and HR letters', async () => {
  const employee = { firstName: 'Aarav', lastName: 'Sharma', employeeCode: 'EMP-1001', status: 'ACTIVE', joinDate: new Date('2025-04-01'), department: { name: 'Engineering' }, designation: { title: 'Engineer' } };
  const run = { month: 12, year: 2026, runCode: 'PR-2026-12' };
  const payslip = {
    payslipNumber: 'PS-202612-001',
    workingDays: 22,
    presentDays: 21,
    paidLeaveDays: 1,
    earningsBreakdown: [{ name: 'Basic Salary', amount: 50000 }],
    deductionsBreakdown: [{ name: 'Employee PF (EPF)', amount: 1800 }],
    grossEarnings: 50000,
    totalDeductions: 1800,
    netPay: 48200,
    employerContributions: { 'Employer PF (EPF)': 1800 },
    status: 'PAID',
  };
  const psBuf = await generatePayslipPdf({ payslip, employee, run, policy: { companyName: 'Test Co', currency: 'INR' }, documentNumber: 'PSPDF-2026-0001' });
  assert.ok(Buffer.isBuffer(psBuf) && psBuf.length > 500);
  assert.equal(psBuf.subarray(0, 5).toString('utf8'), '%PDF-');

  const letterBuf = await generateHrLetterPdf({ type: 'EXPERIENCE_LETTER', employee, policy: { companyName: 'Test Co', currency: 'INR' }, documentNumber: 'EXP-2026-0001' });
  assert.equal(letterBuf.subarray(0, 5).toString('utf8'), '%PDF-');
});

test('Sec 12: India statutory payroll engine handles New vs Old regimes, EPF ceiling, ESI eligibility & state PT', () => {
  assert.equal(calculateProfessionalTax(25000, 'MH', DEFAULT_INDIA_TAX_CONFIG_FY2627.professionalTaxSlabs), 200);
  assert.equal(calculateProfessionalTax(25000, 'DL', DEFAULT_INDIA_TAX_CONFIG_FY2627.professionalTaxSlabs), 0);

  // Low earner (ESI eligible, rebate 87A zeroes tax under New Regime)
  const low = calculateIndiaStatutory({
    monthlyBase: 12000,
    monthlyGross: 18000,
    config: DEFAULT_INDIA_TAX_CONFIG_FY2627,
    profile: { regime: 'NEW', state: 'MH' },
  });
  assert.equal(low.esiEligible, true);
  assert.equal(low.epfEmployee, 1440);
  assert.equal(low.esiEmployee, 135);
  assert.equal(low.monthlyTds, 0);

  // High earner (EPF capped at 15k -> 1800, ESI ineligible, TDS > 0, Old vs New differs)
  const highNew = calculateIndiaStatutory({
    monthlyBase: 80000,
    monthlyGross: 150000,
    config: DEFAULT_INDIA_TAX_CONFIG_FY2627,
    profile: { regime: 'NEW', state: 'KA' },
  });
  assert.equal(highNew.epfEmployee, 1800);
  assert.equal(highNew.esiEligible, false);
  assert.equal(highNew.professionalTax, 200);
  assert.ok(highNew.monthlyTds > 0);

  const highOld = calculateIndiaStatutory({
    monthlyBase: 80000,
    monthlyGross: 150000,
    config: DEFAULT_INDIA_TAX_CONFIG_FY2627,
    profile: { regime: 'OLD', state: 'KA', declared80C: 150000, declared80D: 25000 },
  });
  assert.notEqual(highNew.annualTax, highOld.annualTax);

  // Integrated into computePayslipBreakdown cleanly
  const slip = computePayslipBreakdown({
    baseSalary: 80000,
    workingDays: 22,
    presentDays: 22,
    variablePayTotal: 10000,
    reimbursementTotal: 2500,
    loanDeduction: 5000,
    indiaStatutory: highNew,
  });
  assert.equal(slip.variablePayTotal, 10000);
  assert.equal(slip.reimbursementTotal, 2500);
  assert.equal(slip.loanDeduction, 5000);
  assert.equal(slip.epfEmployee, 1800);
  assert.equal(slip.professionalTax, 200);
  assert.ok(slip.employerContributions['Employer PF (EPF)'] === 1800);
});
