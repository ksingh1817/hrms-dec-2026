import PDFDocument from 'pdfkit';
import { formatIsoDate } from '../utils/dates.js';

function money(val, currency = 'INR') {
  const num = Number(val || 0);
  const symbol = currency === 'INR' ? 'INR ' : currency === 'USD' ? '$' : `${currency} `;
  return `${symbol}${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function bufferFromDoc(buildFn) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 46, info: { Producer: 'Meridian HRMS' } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    buildFn(doc);
    doc.end();
  });
}

function drawHeader(doc, { companyName, title, docNumber, generatedAt }) {
  doc.rect(46, 40, 503, 58).fill('#0f172a');
  doc.fillColor('#ffffff').fontSize(17).font('Helvetica-Bold').text(companyName || 'Meridian HRMS', 62, 54);
  doc.fontSize(10).font('Helvetica').fillColor('#cbd5e1').text(title, 62, 76);

  doc.fillColor('#e2e8f0').fontSize(9).font('Helvetica')
    .text(`Doc #: ${docNumber}`, 360, 56, { width: 175, align: 'right' })
    .text(`Issued: ${generatedAt}`, 360, 72, { width: 175, align: 'right' });

  doc.moveDown(3);
  doc.y = 118;
  doc.fillColor('#0f172a');
}

function drawFooter(doc) {
  const y = 760;
  doc.moveTo(46, y - 10).lineTo(549, y - 10).strokeColor('#e2e8f0').lineWidth(1).stroke();
  doc.fillColor('#64748b').fontSize(8).font('Helvetica')
    .text('This is a computer-generated document from Meridian HRMS. Authorized signature slot reserved below if required.', 46, y, { align: 'center', width: 503 });
}

export function generatePayslipPdf({ payslip, employee, run, policy, documentNumber }) {
  const currency = policy?.currency || 'INR';
  const companyName = policy?.companyName || 'Meridian HRMS';
  const periodLabel = `${String(run.month).padStart(2, '0')}/${run.year}`;
  const issued = new Date().toISOString().slice(0, 10);

  return bufferFromDoc((doc) => {
    drawHeader(doc, {
      companyName,
      title: `Salary Payslip — Period ${periodLabel}`,
      docNumber: documentNumber || payslip.payslipNumber,
      generatedAt: issued,
    });

    // Employee meta card
    doc.roundedRect(46, doc.y, 503, 74, 6).fillAndStroke('#f8fafc', '#e2e8f0');
    const cardY = doc.y + 12;
    doc.fillColor('#475569').fontSize(8).font('Helvetica-Bold');
    doc.text('EMPLOYEE NAME', 60, cardY).text('EMPLOYEE CODE', 235, cardY).text('DEPARTMENT', 385, cardY);
    doc.fillColor('#0f172a').fontSize(10).font('Helvetica-Bold');
    doc.text(`${employee.firstName} ${employee.lastName}`, 60, cardY + 12);
    doc.font('Helvetica').text(employee.employeeCode || '—', 235, cardY + 12);
    doc.text(employee.department?.name || '—', 385, cardY + 12);

    doc.fillColor('#475569').fontSize(8).font('Helvetica-Bold');
    doc.text('DESIGNATION', 60, cardY + 34).text('WORKING / PRESENT', 235, cardY + 34).text('PAYSLIP STATUS', 385, cardY + 34);
    doc.fillColor('#0f172a').fontSize(9.5).font('Helvetica');
    doc.text(employee.designation?.title || '—', 60, cardY + 46);
    doc.text(`${payslip.workingDays}d / ${payslip.presentDays}d (Paid Leave: ${payslip.paidLeaveDays}d)`, 235, cardY + 46);
    doc.text(payslip.status, 385, cardY + 46);

    doc.y = cardY + 80;

    // Two-column earnings vs deductions
    const earnings = Array.isArray(payslip.earningsBreakdown) ? payslip.earningsBreakdown : [];
    const deductions = Array.isArray(payslip.deductionsBreakdown) ? payslip.deductionsBreakdown : [];

    const tableTop = doc.y;
    const leftX = 46;
    const rightX = 304;
    const colW = 245;

    doc.rect(leftX, tableTop, colW, 24).fill('#ecfdf5');
    doc.rect(rightX, tableTop, colW, 24).fill('#fff1f2');
    doc.fillColor('#065f46').fontSize(9).font('Helvetica-Bold').text('EARNINGS', leftX + 10, tableTop + 8);
    doc.fillColor('#9f1239').fontSize(9).font('Helvetica-Bold').text('DEDUCTIONS', rightX + 10, tableTop + 8);

    const rowCount = Math.max(earnings.length, deductions.length, 1);
    let y = tableTop + 28;
    doc.fontSize(9).font('Helvetica').fillColor('#1e293b');
    for (let i = 0; i < rowCount; i += 1) {
      if (earnings[i]) {
        doc.text(earnings[i].name, leftX + 10, y, { width: 150 });
        doc.text(money(earnings[i].amount, currency), leftX + 150, y, { width: 85, align: 'right' });
      }
      if (deductions[i]) {
        doc.text(deductions[i].name, rightX + 10, y, { width: 150 });
        doc.text(money(deductions[i].amount, currency), rightX + 150, y, { width: 85, align: 'right' });
      }
      y += 20;
      doc.moveTo(leftX, y - 4).lineTo(leftX + colW, y - 4).strokeColor('#f1f5f9').lineWidth(0.5).stroke();
      doc.moveTo(rightX, y - 4).lineTo(rightX + colW, y - 4).strokeColor('#f1f5f9').lineWidth(0.5).stroke();
    }

    // Totals row
    doc.rect(leftX, y + 4, colW, 24).fill('#f8fafc');
    doc.rect(rightX, y + 4, colW, 24).fill('#f8fafc');
    doc.font('Helvetica-Bold').fillColor('#0f172a')
      .text('Gross Earnings', leftX + 10, y + 12)
      .text(money(payslip.grossEarnings, currency), leftX + 150, y + 12, { width: 85, align: 'right' })
      .text('Total Deductions', rightX + 10, y + 12)
      .text(money(payslip.totalDeductions, currency), rightX + 150, y + 12, { width: 85, align: 'right' });

    y += 44;

    // Net pay highlight box
    doc.roundedRect(46, y, 503, 46, 6).fill('#0f766e');
    doc.fillColor('#ccfbf1').fontSize(9).font('Helvetica-Bold').text('NET PAYABLE SALARY', 64, y + 11);
    doc.fillColor('#ffffff').fontSize(17).font('Helvetica-Bold').text(money(payslip.netPay, currency), 320, y + 13, { width: 212, align: 'right' });
    y += 66;

    // Employer statutory contributions if present
    if (payslip.employerContributions && typeof payslip.employerContributions === 'object') {
      const entries = Object.entries(payslip.employerContributions).filter(([, v]) => Number(v) > 0);
      if (entries.length > 0) {
        doc.fillColor('#0f172a').fontSize(10).font('Helvetica-Bold').text('Employer Statutory Contributions (Informational)', 46, y);
        y += 18;
        doc.font('Helvetica').fontSize(9).fillColor('#334155');
        for (const [label, amt] of entries) {
          doc.text(label, 54, y).text(money(amt, currency), 320, y, { width: 120, align: 'right' });
          y += 16;
        }
        y += 10;
      }
    }

    // Reimbursements informational line if included
    if (Number(payslip.reimbursementTotal || 0) > 0) {
      doc.fillColor('#334155').fontSize(9).font('Helvetica')
        .text(`Approved Expense Reimbursements included: ${money(payslip.reimbursementTotal, currency)}`, 46, y);
      y += 24;
    }

    // Signature block
    const sigY = Math.max(y + 40, 640);
    doc.moveTo(360, sigY).lineTo(540, sigY).strokeColor('#94a3b8').lineWidth(0.8).stroke();
    doc.fillColor('#475569').fontSize(8.5).font('Helvetica')
      .text('Authorized Signatory', 360, sigY + 6, { width: 180, align: 'center' })
      .text(companyName, 360, sigY + 18, { width: 180, align: 'center' });

    drawFooter(doc);
  });
}

export function generateHrLetterPdf({ type, employee, policy, documentNumber, extra = {} }) {
  const companyName = policy?.companyName || 'Meridian HRMS';
  const currency = policy?.currency || 'INR';
  const issued = new Date().toISOString().slice(0, 10);
  const fullName = `${employee.firstName} ${employee.lastName}`;
  const titles = {
    OFFER_LETTER: 'Offer of Employment',
    EXPERIENCE_LETTER: 'Experience & Relieving Letter',
    EMPLOYMENT_VERIFICATION: 'Employment Verification Letter',
    SALARY_CERTIFICATE: 'Salary Certificate',
    ONBOARDING_SUMMARY: 'Onboarding Summary Letter',
  };

  return bufferFromDoc((doc) => {
    drawHeader(doc, {
      companyName,
      title: titles[type] || 'Official HR Document',
      docNumber: documentNumber,
      generatedAt: issued,
    });

    doc.font('Helvetica').fontSize(10.5).fillColor('#1e293b');
    doc.text(`Date: ${issued}`);
    doc.moveDown(1);
    doc.text(`To: ${fullName} (${employee.employeeCode || 'N/A'})`);
    if (employee.designation?.title) doc.text(`Designation: ${employee.designation.title}`);
    if (employee.department?.name) doc.text(`Department: ${employee.department.name}`);
    doc.moveDown(1.5);

    doc.font('Helvetica-Bold').fontSize(12).text(`Subject: ${titles[type] || 'HR Verification'}`);
    doc.moveDown(1);
    doc.font('Helvetica').fontSize(10.5).lineGap(4);

    if (type === 'OFFER_LETTER') {
      doc.text(
        `We are pleased to extend an offer of employment with ${companyName} for the position of ${extra.designationTitle || employee.designation?.title || 'Team Member'}.`
      );
      doc.moveDown(0.8);
      if (extra.annualCtc) doc.text(`Annual Compensation (CTC): ${money(extra.annualCtc, currency)}`);
      doc.text(`Proposed Joining Date: ${extra.startDate || formatIsoDate(employee.joinDate) || issued}`);
      doc.moveDown(0.8);
      doc.text(extra.terms || 'This offer is subject to standard background verification, policy acceptance, and execution of employment agreements.');
    } else if (type === 'EXPERIENCE_LETTER') {
      doc.text(
        `This is to certify that ${fullName} (${employee.employeeCode}) was employed with ${companyName} from ${formatIsoDate(employee.joinDate) || 'N/A'} to ${formatIsoDate(employee.exitDate) || issued} as ${employee.designation?.title || 'Employee'}${employee.department?.name ? ` in the ${employee.department.name} department` : ''}.`
      );
      doc.moveDown(0.8);
      doc.text('During their tenure, they discharged their responsibilities professionally. We wish them every success in future endeavors.');
    } else if (type === 'SALARY_CERTIFICATE') {
      const monthlyBase = Number(extra.baseSalary || 0);
      doc.text(
        `This is to certify that ${fullName} (${employee.employeeCode}) is employed with ${companyName} since ${formatIsoDate(employee.joinDate) || 'N/A'} as ${employee.designation?.title || 'Employee'}.`
      );
      doc.moveDown(0.8);
      doc.text(`Current Monthly Basic Salary: ${money(monthlyBase, currency)}`);
      doc.text(`Estimated Annual Base Salary: ${money(monthlyBase * 12, currency)}`);
      doc.moveDown(0.8);
      doc.text('This certificate is issued upon the employee’s request for official verification purposes only.');
    } else if (type === 'ONBOARDING_SUMMARY') {
      doc.text(
        `Welcome to ${companyName}, ${fullName}! Your employee profile (${employee.employeeCode}) has been registered with joining date ${formatIsoDate(employee.joinDate) || issued}.`
      );
      doc.moveDown(0.8);
      doc.text('Please ensure all mandatory onboarding tasks, compliance declarations, and IT asset acknowledgments are completed inside the HRMS portal.');
    } else {
      doc.text(
        `To Whom It May Concern, this confirms that ${fullName} (${employee.employeeCode}) is currently employed with ${companyName} (${employee.status}) since ${formatIsoDate(employee.joinDate) || 'N/A'} as ${employee.designation?.title || 'Employee'}.`
      );
    }

    const sigY = 580;
    doc.moveTo(46, sigY).lineTo(226, sigY).strokeColor('#94a3b8').lineWidth(0.8).stroke();
    doc.fillColor('#0f172a').fontSize(9.5).font('Helvetica-Bold').text('Human Resources Department', 46, sigY + 8);
    doc.font('Helvetica').fillColor('#475569').text(companyName, 46, sigY + 22);
    doc.fontSize(8.5).fillColor('#64748b').text('e-Signature Status: NOT_REQUESTED (provider slot ready)', 46, sigY + 42);

    drawFooter(doc);
  });
}
