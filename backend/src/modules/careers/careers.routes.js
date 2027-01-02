import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { isValidHttpUrl } from '../../utils/dates.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getActivePolicy } from '../../utils/policyHelper.js';
import { recordAuditLog } from '../../utils/audit.js';
import { isCloudinaryConfigured, uploadBufferToCloudinary } from '../../services/storageService.js';
import { queueEmail } from '../../services/emailService.js';

const router = Router();

const RESUME_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const MAX_RESUME_BYTES = 10 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_BYTES, files: 1 },
});

const readLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});

const applyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many applications submitted from this IP. Please try again later.' },
});

const applySchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(40).optional().nullable(),
  resumeUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => !v || isValidHttpUrl(v), 'Resume URL must start with http:// or https://')
    .optional()
    .nullable(),
  expectedSalary: z.coerce.number().min(0).optional().nullable(),
  noticePeriodDays: z.coerce.number().int().min(0).max(180).optional().nullable(),
  coverNote: z.string().trim().max(1500).optional().nullable(),
  // Honeypot spam trap — real humans never fill this hidden field
  website: z.string().max(200).optional().nullable(),
  captchaToken: z.string().max(2048).optional().nullable(),
});

// Strict allow-list DTO so internal recruitment fields are NEVER exposed publicly
const PUBLIC_JOB_SELECT = {
  id: true,
  code: true,
  title: true,
  location: true,
  employmentType: true,
  openPositions: true,
  salaryMin: true,
  salaryMax: true,
  currency: true,
  description: true,
  requirements: true,
  closingDate: true,
  createdAt: true,
  department: { select: { id: true, name: true } },
  designation: { select: { id: true, title: true } },
};

async function verifyTurnstileToken(token, remoteIp) {
  if (!env.turnstile?.enabled) return true;
  if (!token) {
    throw AppError.badRequest('Bot verification (CAPTCHA) is required.');
  }
  const params = new URLSearchParams({
    secret: env.turnstile.secretKey,
    response: token,
    ...(remoteIp ? { remoteip: remoteIp } : {}),
  });
  const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await resp.json().catch(() => null);
  if (!data?.success) {
    throw AppError.badRequest('CAPTCHA verification failed. Please retry.');
  }
  return true;
}

router.get(
  '/config',
  readLimiter,
  asyncHandler(async (_req, res) => {
    const policy = await getActivePolicy();
    res.json({
      success: true,
      data: {
        companyName: policy?.companyName || 'Meridian HRMS',
        resumeUploadEnabled: isCloudinaryConfigured(),
        captchaRequired: Boolean(env.turnstile?.enabled),
      },
    });
  })
);

router.get(
  '/jobs',
  readLimiter,
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 12, 50);
    const where = { status: 'OPEN' };
    if (req.query.departmentId) where.departmentId = String(req.query.departmentId);
    if (req.query.employmentType) where.employmentType = String(req.query.employmentType);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      where.OR = [
        { title: { contains: s, mode: 'insensitive' } },
        { location: { contains: s, mode: 'insensitive' } },
        { description: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [jobs, total] = await Promise.all([
      prisma.jobPosting.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: PUBLIC_JOB_SELECT,
      }),
      prisma.jobPosting.count({ where }),
    ]);

    res.json({ success: true, data: jobs, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.get(
  '/jobs/:id',
  readLimiter,
  asyncHandler(async (req, res) => {
    const job = await prisma.jobPosting.findFirst({
      where: { id: req.params.id, status: 'OPEN' },
      select: PUBLIC_JOB_SELECT,
    });
    if (!job) throw AppError.notFound('This job posting is not currently open.');
    res.json({ success: true, data: job });
  })
);

router.post(
  '/jobs/:id/apply',
  applyLimiter,
  upload.single('resume'),
  asyncHandler(async (req, res) => {
    const parsed = applySchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw AppError.badRequest('Please check your application details.', parsed.error.flatten().fieldErrors);
    }
    const payload = parsed.data;

    // Honeypot check: reject automated bots filling hidden website field
    if (payload.website && payload.website.trim().length > 0) {
      throw AppError.badRequest('Application rejected by spam protection.');
    }

    await verifyTurnstileToken(payload.captchaToken, req.ip);

    const job = await prisma.jobPosting.findFirst({
      where: { id: req.params.id, status: 'OPEN' },
      select: { id: true, code: true, title: true, closingDate: true },
    });
    if (!job) throw AppError.notFound('This job posting is closed or unavailable.');
    if (job.closingDate && new Date(job.closingDate) < new Date(new Date().toISOString().slice(0, 10))) {
      throw AppError.badRequest('Applications for this job posting have closed.');
    }

    const email = payload.email.toLowerCase();
    const duplicate = await prisma.candidate.findFirst({
      where: { jobPostingId: job.id, email },
      select: { id: true },
    });
    if (duplicate) {
      throw AppError.conflict('You have already applied for this position with this email address.');
    }

    let resumeUrl = payload.resumeUrl || null;
    if (req.file) {
      if (!RESUME_MIME_TYPES.has(req.file.mimetype)) {
        throw AppError.badRequest('Resume must be a PDF, DOC, or DOCX file.');
      }
      if (!isCloudinaryConfigured()) {
        throw AppError.badRequest('Cloud resume upload is currently unavailable. Please provide a public resume link instead.');
      }
      const uploaded = await uploadBufferToCloudinary({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        category: 'CANDIDATE_RESUME',
        entityType: 'JobPosting',
        entityId: job.id,
        isPublic: false,
      });
      resumeUrl = uploaded.secureUrl;
    }

    const trackingToken = `APP-${randomBytes(5).toString('hex').toUpperCase()}`;

    const candidate = await prisma.candidate.create({
      data: {
        jobPostingId: job.id,
        firstName: payload.firstName,
        lastName: payload.lastName,
        email,
        phone: payload.phone || null,
        resumeUrl,
        source: 'Careers Portal',
        stage: 'APPLIED',
        expectedSalary: payload.expectedSalary || null,
        noticePeriodDays: payload.noticePeriodDays ?? null,
        notes: payload.coverNote || null,
        trackingToken,
      },
      select: {
        id: true,
        trackingToken: true,
        stage: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      req,
      action: 'CAREERS_APPLICATION_SUBMITTED',
      entityType: 'Candidate',
      entityId: candidate.id,
      summary: `Public application submitted for "${job.title}" (${job.code}) via Careers Portal.`,
    });

    queueEmail({
      toEmail: email,
      recipientName: payload.firstName,
      templateKey: 'application_received',
      idempotencyKey: `careers-app:${candidate.id}`,
      data: { jobTitle: job.title, trackingToken },
    });

    res.status(201).json({
      success: true,
      data: {
        trackingToken: candidate.trackingToken,
        jobTitle: job.title,
        jobCode: job.code,
        stage: candidate.stage,
        submittedAt: candidate.createdAt,
      },
    });
  })
);

router.get(
  '/track/:token',
  readLimiter,
  asyncHandler(async (req, res) => {
    const token = String(req.params.token || '').trim().toUpperCase();
    if (!/^APP-[A-F0-9]{10}$/.test(token)) {
      throw AppError.notFound('Application tracking code not found.');
    }
    const candidate = await prisma.candidate.findUnique({
      where: { trackingToken: token },
      select: {
        trackingToken: true,
        stage: true,
        createdAt: true,
        updatedAt: true,
        jobPosting: { select: { title: true, code: true, location: true } },
      },
    });
    if (!candidate) {
      throw AppError.notFound('Application tracking code not found.');
    }
    res.json({
      success: true,
      data: {
        trackingToken: candidate.trackingToken,
        jobTitle: candidate.jobPosting.title,
        jobCode: candidate.jobPosting.code,
        location: candidate.jobPosting.location,
        stage: candidate.stage,
        submittedAt: candidate.createdAt,
        updatedAt: candidate.updatedAt,
      },
    });
  })
);

export default router;
