import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { recordAuditLog } from '../../utils/audit.js';
import { retryEmailLog, retryFailedEmails, sendTemplatedEmail } from '../../services/emailService.js';
import { authenticate } from '../../middleware/auth.js';
import { requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const testEmailSchema = z.object({
  toEmail: z.string().email().optional(),
});

router.get(
  '/status',
  requireAnyPermission('roles:read', 'audit:read', 'roles:manage'),
  asyncHandler(async (_req, res) => {
    res.json({
      success: true,
      data: {
        provider: 'nodemailer-smtp',
        configured: env.smtp.enabled,
        hostConfigured: Boolean(env.smtp.host),
        port: env.smtp.port,
        secure: env.smtp.secure,
        from: env.smtp.enabled ? env.smtp.from : null,
      },
    });
  })
);

router.get(
  '/emails',
  requireAnyPermission('audit:read', 'roles:manage'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.templateKey) where.templateKey = String(req.query.templateKey);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      where.OR = [
        { toEmail: { contains: s, mode: 'insensitive' } },
        { subject: { contains: s, mode: 'insensitive' } },
        { templateKey: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [logs, total] = await Promise.all([
      prisma.emailDeliveryLog.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.emailDeliveryLog.count({ where }),
    ]);

    res.json({ success: true, data: logs, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/emails/:id/retry',
  requirePermission('roles:manage'),
  asyncHandler(async (req, res) => {
    if (!env.smtp.enabled) {
      throw AppError.badRequest('SMTP is not configured in backend/.env. Set SMTP_HOST, SMTP_USER, and SMTP_PASS first.');
    }
    const result = await retryEmailLog(req.params.id);
    if (!result) throw AppError.notFound('Email log not found');
    await recordAuditLog({
      req,
      action: 'EMAIL_RETRY_TRIGGERED',
      entityType: 'EmailDeliveryLog',
      entityId: result.id,
      summary: `Retried email "${result.subject}" to ${result.toEmail} -> ${result.status}.`,
    });
    res.json({ success: true, data: result });
  })
);

router.post(
  '/emails/retry-failed',
  requirePermission('roles:manage'),
  asyncHandler(async (req, res) => {
    if (!env.smtp.enabled) {
      throw AppError.badRequest('SMTP is not configured in backend/.env.');
    }
    const summary = await retryFailedEmails(25);
    await recordAuditLog({
      req,
      action: 'EMAIL_BULK_RETRY',
      entityType: 'EmailDeliveryLog',
      summary: `Retried ${summary.attempted} failed/skipped emails (${summary.sent} sent, ${summary.failed} failed).`,
    });
    res.json({ success: true, data: summary });
  })
);

router.post(
  '/test',
  requirePermission('roles:manage'),
  validate({ body: testEmailSchema }),
  asyncHandler(async (req, res) => {
    if (!env.smtp.enabled) {
      throw AppError.badRequest('SMTP is not configured in backend/.env. Set SMTP_HOST, SMTP_USER, and SMTP_PASS first.');
    }
    const target = (req.body.toEmail || req.user.email).trim().toLowerCase();
    const log = await sendTemplatedEmail({
      toEmail: target,
      recipientName: req.user.employee?.firstName || 'Administrator',
      templateKey: 'smtp_test',
      data: { triggeredBy: req.user.email },
    });
    if (log?.status !== 'SENT') {
      throw AppError.badRequest(`Test email failed: ${log?.lastError || 'unknown SMTP error'}`);
    }
    res.json({ success: true, data: log });
  })
);

export default router;
