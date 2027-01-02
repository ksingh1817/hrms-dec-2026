import nodemailer from 'nodemailer';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { renderEmailTemplate } from './emailTemplates.js';

let cachedTransporter = null;

function getTransporter() {
  if (!env.smtp.enabled) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
    });
  }
  return cachedTransporter;
}

export function resetEmailTransporter() {
  cachedTransporter = null;
}

function getPrimaryClientUrl() {
  return String(env.clientUrl || '').split(',')[0].trim();
}

function sanitizePayloadSummary(data = {}) {
  const safe = {};
  const blocked = new Set(['password', 'token', 'accessToken', 'refreshToken', 'bankAccountNumber', 'taxId', 'salary', 'netPay', 'grossEarnings']);
  for (const [k, v] of Object.entries(data)) {
    if (blocked.has(k)) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
      safe[k] = v;
    }
  }
  return safe;
}

async function deliverNow(logId, { toEmail, subject, html, text }, transporterOverride = null) {
  const transporter = transporterOverride || getTransporter();
  if (!transporter) {
    return prisma.emailDeliveryLog.update({
      where: { id: logId },
      data: {
        status: 'SKIPPED',
        lastError: 'SMTP not configured in environment (.env)',
      },
    });
  }

  let lastErr = null;
  const maxInlineTries = 2;
  for (let attempt = 1; attempt <= maxInlineTries; attempt += 1) {
    try {
      const info = await transporter.sendMail({
        from: env.smtp.from,
        to: toEmail,
        subject,
        html,
        text,
      });
      return await prisma.emailDeliveryLog.update({
        where: { id: logId },
        data: {
          status: 'SENT',
          attempts: { increment: 1 },
          providerMessageId: info?.messageId || null,
          lastError: null,
          sentAt: new Date(),
        },
      });
    } catch (err) {
      lastErr = err;
      await prisma.emailDeliveryLog.update({
        where: { id: logId },
        data: {
          attempts: { increment: 1 },
          lastError: String(err?.message || 'SMTP delivery failed').slice(0, 500),
        },
      });
    }
  }

  logger.warn({ category: 'email', logId, err: lastErr?.message }, 'Email delivery failed after inline retries');
  return prisma.emailDeliveryLog.update({
    where: { id: logId },
    data: {
      status: 'FAILED',
      lastError: String(lastErr?.message || 'SMTP delivery failed').slice(0, 500),
    },
  });
}

export async function sendTemplatedEmail({
  toEmail,
  recipientName = null,
  templateKey,
  data = {},
  idempotencyKey = null,
  transporterOverride = null,
}) {
  if (!toEmail || typeof toEmail !== 'string' || !toEmail.includes('@')) {
    return null;
  }

  if (idempotencyKey) {
    const existing = await prisma.emailDeliveryLog.findUnique({ where: { idempotencyKey } });
    if (existing) {
      return existing;
    }
  }

  const rendered = renderEmailTemplate(templateKey, {
    ...data,
    recipientName: recipientName || data.recipientName,
    appUrl: data.appUrl || getPrimaryClientUrl(),
  });

  const log = await prisma.emailDeliveryLog.create({
    data: {
      idempotencyKey: idempotencyKey || null,
      templateKey,
      toEmail: toEmail.trim().toLowerCase(),
      recipientName: recipientName || null,
      subject: rendered.subject,
      payloadSummary: sanitizePayloadSummary(data),
      status: env.smtp.enabled || transporterOverride ? 'PENDING' : 'SKIPPED',
      lastError: env.smtp.enabled || transporterOverride ? null : 'SMTP not configured in environment (.env)',
    },
  });

  if (!env.smtp.enabled && !transporterOverride) {
    return log;
  }

  return deliverNow(
    log.id,
    { toEmail: log.toEmail, subject: rendered.subject, html: rendered.html, text: rendered.text },
    transporterOverride
  );
}

/**
 * Fire-and-forget async email dispatch so API responses never block on SMTP timeouts.
 */
export function queueEmail(params) {
  setImmediate(() => {
    sendTemplatedEmail(params).catch((err) => {
      logger.warn({ category: 'email', templateKey: params?.templateKey, err: err?.message }, 'Queued email failed');
    });
  });
}

export async function retryEmailLog(id) {
  const existing = await prisma.emailDeliveryLog.findUnique({ where: { id } });
  if (!existing) return null;
  if (existing.status === 'SENT') return existing;

  const rendered = renderEmailTemplate(existing.templateKey, {
    ...(existing.payloadSummary || {}),
    recipientName: existing.recipientName,
    appUrl: getPrimaryClientUrl(),
  });

  return deliverNow(existing.id, {
    toEmail: existing.toEmail,
    subject: existing.subject || rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });
}

export async function retryFailedEmails(limit = 20) {
  if (!env.smtp.enabled) {
    return { attempted: 0, sent: 0, failed: 0, reason: 'SMTP not configured' };
  }
  const logs = await prisma.emailDeliveryLog.findMany({
    where: { status: { in: ['FAILED', 'SKIPPED'] } },
    orderBy: { createdAt: 'asc' },
    take: Math.min(50, Math.max(1, limit)),
  });

  let sent = 0;
  let failed = 0;
  for (const log of logs) {
    const res = await retryEmailLog(log.id);
    if (res?.status === 'SENT') sent += 1;
    else failed += 1;
  }
  return { attempted: logs.length, sent, failed };
}
