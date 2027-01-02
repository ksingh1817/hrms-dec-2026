import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getActivePolicy } from '../../utils/policyHelper.js';
import { recordAuditLog } from '../../utils/audit.js';
import { generateHrLetterPdf, generatePayslipPdf } from '../../services/pdfService.js';
import { isCloudinaryConfigured, uploadBufferToCloudinary } from '../../services/storageService.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const generateLetterSchema = z.object({
  type: z.enum([
    'OFFER_LETTER',
    'EXPERIENCE_LETTER',
    'EMPLOYMENT_VERIFICATION',
    'SALARY_CERTIFICATE',
    'ONBOARDING_SUMMARY',
  ]),
  employeeId: z.string().uuid(),
  storeInCloud: z.boolean().optional().default(false),
  extra: z.object({
    designationTitle: z.string().max(120).optional(),
    annualCtc: z.number().min(0).optional(),
    startDate: z.string().optional(),
    terms: z.string().max(1000).optional(),
  }).optional(),
});

async function nextDocumentNumber(type) {
  const prefixMap = {
    PAYSLIP: 'PSPDF',
    OFFER_LETTER: 'OFFER',
    EXPERIENCE_LETTER: 'EXP',
    EMPLOYMENT_VERIFICATION: 'VER',
    SALARY_CERTIFICATE: 'SALC',
    ONBOARDING_SUMMARY: 'ONB',
  };
  const prefix = `${prefixMap[type] || 'DOC'}-${new Date().getUTCFullYear()}-`;
  const count = await prisma.generatedDocument.count({ where: { documentNumber: { startsWith: prefix } } });
  return `${prefix}${String(count + 1).padStart(4, '0')}`;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const canReadAll = hasPermission(req.user, 'payroll:read_all') || hasPermission(req.user, 'employees:manage');
    const where = {};
    if (!canReadAll) {
      if (!req.user.employeeId) {
        return res.json({ success: true, data: [], meta: buildPaginationMeta(0, page, limit) });
      }
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }
    if (req.query.type) where.type = String(req.query.type);

    const [docs, total] = await Promise.all([
      prisma.generatedDocument.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          fileAsset: { select: { id: true, secureUrl: true, bytes: true } },
        },
      }),
      prisma.generatedDocument.count({ where }),
    ]);

    res.json({ success: true, data: docs, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.get(
  '/payslips/:payslipId/pdf',
  requireAnyPermission('payroll:read_own', 'payroll:read_all'),
  asyncHandler(async (req, res) => {
    const payslip = await prisma.payslip.findUnique({
      where: { id: req.params.payslipId },
      include: {
        payrollRun: true,
        employee: {
          include: {
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
      },
    });
    if (!payslip) throw AppError.notFound('Payslip not found');

    const canReadAll = hasPermission(req.user, 'payroll:read_all');
    if (!canReadAll && payslip.employeeId !== req.user.employeeId) {
      throw AppError.forbidden('You can only download your own payslip');
    }

    const policy = await getActivePolicy();
    const documentNumber = await nextDocumentNumber('PAYSLIP');
    const pdfBuffer = await generatePayslipPdf({
      payslip,
      employee: payslip.employee,
      run: payslip.payrollRun,
      policy,
      documentNumber,
    });

    await prisma.generatedDocument.create({
      data: {
        documentNumber,
        type: 'PAYSLIP',
        title: `Payslip ${payslip.payslipNumber} (${String(payslip.payrollRun.month).padStart(2, '0')}/${payslip.payrollRun.year})`,
        employeeId: payslip.employeeId,
        entityType: 'Payslip',
        entityId: payslip.id,
        generatedById: req.user.id,
        metadata: { payslipNumber: payslip.payslipNumber, runCode: payslip.payrollRun.runCode },
      },
    });

    await recordAuditLog({
      req,
      action: 'PAYSLIP_PDF_GENERATED',
      entityType: 'Payslip',
      entityId: payslip.id,
      summary: `Generated payslip PDF ${documentNumber} for ${payslip.payslipNumber}.`,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payslip.payslipNumber}.pdf"`);
    res.send(pdfBuffer);
  })
);

router.post(
  '/generate',
  requireAnyPermission('employees:manage', 'payroll:manage', 'recruitment:manage', 'payroll:read_own'),
  validate({ body: generateLetterSchema }),
  asyncHandler(async (req, res) => {
    const { type, employeeId, storeInCloud = false, extra = {} } = req.body;
    const canManageHr =
      hasPermission(req.user, 'employees:manage') ||
      hasPermission(req.user, 'payroll:manage') ||
      hasPermission(req.user, 'recruitment:manage');

    if (!canManageHr) {
      if (employeeId !== req.user.employeeId || !['EMPLOYMENT_VERIFICATION', 'SALARY_CERTIFICATE'].includes(type)) {
        throw AppError.forbidden('You can only generate verification letters for your own profile');
      }
    }

    const employee = await prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        department: { select: { name: true } },
        designation: { select: { title: true } },
        salaries: { where: { isActive: true }, take: 1 },
      },
    });
    if (!employee) throw AppError.notFound('Employee not found');

    const policy = await getActivePolicy();
    const documentNumber = await nextDocumentNumber(type);
    const pdfBuffer = await generateHrLetterPdf({
      type,
      employee,
      policy,
      documentNumber,
      extra: {
        ...extra,
        baseSalary: employee.salaries?.[0]?.baseSalary || 0,
      },
    });

    let fileAsset = null;
    if (storeInCloud && isCloudinaryConfigured()) {
      fileAsset = await uploadBufferToCloudinary({
        buffer: pdfBuffer,
        originalName: `${documentNumber}.pdf`,
        mimeType: 'application/pdf',
        category: 'GENERATED_PDF',
        entityType: 'Employee',
        entityId: employee.id,
        uploadedById: req.user.id,
      });
    }

    const record = await prisma.generatedDocument.create({
      data: {
        documentNumber,
        type,
        title: `${type.replaceAll('_', ' ')} — ${employee.firstName} ${employee.lastName}`,
        employeeId: employee.id,
        entityType: 'Employee',
        entityId: employee.id,
        fileAssetId: fileAsset?.id || null,
        generatedById: req.user.id,
        metadata: { storedInCloud: Boolean(fileAsset) },
      },
    });

    await recordAuditLog({
      req,
      action: 'HR_DOCUMENT_GENERATED',
      entityType: 'GeneratedDocument',
      entityId: record.id,
      summary: `Generated ${type} (${documentNumber}) for ${employee.firstName} ${employee.lastName}.`,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Document-Number', documentNumber);
    res.setHeader('Content-Disposition', `attachment; filename="${documentNumber}.pdf"`);
    res.send(pdfBuffer);
  })
);

export default router;
