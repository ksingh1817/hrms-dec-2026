import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { addUtcDays, isValidHttpUrl, toUtcDateOnly } from '../../utils/dates.js';
import { hashPassword } from '../../utils/password.js';
import { initializeEmployeeLeaveQuotas } from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { nextEmployeeCode, nextJobCode } from '../../utils/scoping.js';
import { recordAuditLog } from '../../utils/audit.js';
import { queueEmail } from '../../services/emailService.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const jobSchema = z.object({
  title: z.string().min(2).max(120),
  code: z.string().min(2).max(30).optional(),
  departmentId: z.string().uuid().optional().nullable(),
  designationId: z.string().uuid().optional().nullable(),
  hiringManagerId: z.string().uuid().optional().nullable(),
  location: z.string().max(120).optional().default('Remote / Hybrid'),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).optional().default('FULL_TIME'),
  openPositions: z.number().int().min(1).max(100).optional().default(1),
  salaryMin: z.number().min(0).optional().nullable(),
  salaryMax: z.number().min(0).optional().nullable(),
  currency: z.string().max(5).optional().default('USD'),
  description: z.string().min(5).max(2000),
  requirements: z.string().max(2000).optional().nullable(),
  status: z.enum(['DRAFT', 'OPEN', 'ON_HOLD', 'CLOSED']).optional().default('OPEN'),
  closingDate: z.string().optional().nullable(),
});

const candidateSchema = z.object({
  jobPostingId: z.string().uuid(),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  email: z.string().email(),
  phone: z.string().max(40).optional().nullable(),
  resumeUrl: z.string().max(500).refine((v) => isValidHttpUrl(v), 'Must be http/https URL').optional().nullable(),
  source: z.string().max(60).optional().default('Direct'),
  stage: z.enum(['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN']).optional().default('APPLIED'),
  rating: z.number().int().min(1).max(5).optional().nullable(),
  expectedSalary: z.number().min(0).optional().nullable(),
  noticePeriodDays: z.number().int().min(0).max(180).optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
});

const interviewSchema = z.object({
  candidateId: z.string().uuid(),
  interviewerId: z.string().uuid().optional().nullable(),
  roundName: z.string().min(2).max(100),
  scheduledAt: z.string().min(8),
  durationMinutes: z.number().int().min(15).max(240).optional().default(60),
  mode: z.enum(['VIDEO', 'PHONE', 'IN_PERSON']).optional().default('VIDEO'),
  meetingLink: z.string().max(400).refine((v) => isValidHttpUrl(v), 'Must be http/https URL').optional().nullable(),
  status: z.enum(['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional().default('SCHEDULED'),
  feedback: z.string().max(1000).optional().nullable(),
  score: z.number().int().min(1).max(10).optional().nullable(),
  recommendation: z.enum(['STRONG_HIRE', 'HIRE', 'HOLD', 'NO_HIRE']).optional().nullable(),
});

const offerSchema = z.object({
  offeredSalary: z.number().min(0),
  currency: z.string().max(5).optional().default('USD'),
  startDate: z.string().min(8),
  expiresAt: z.string().optional().nullable(),
  status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED']).optional().default('SENT'),
  terms: z.string().max(1000).optional().nullable(),
});

// Jobs
router.get(
  '/jobs',
  requirePermission('recruitment:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      where.OR = [
        { title: { contains: s, mode: 'insensitive' } },
        { code: { contains: s, mode: 'insensitive' } },
        { location: { contains: s, mode: 'insensitive' } },
      ];
    }
    const [jobs, total] = await Promise.all([
      prisma.jobPosting.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, title: true } },
          hiringManager: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { candidates: true } },
        },
      }),
      prisma.jobPosting.count({ where }),
    ]);
    res.json({ success: true, data: jobs, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/jobs',
  requirePermission('recruitment:manage'),
  validate({ body: jobSchema }),
  asyncHandler(async (req, res) => {
    const code = req.body.code || (await nextJobCode(new Date().getUTCFullYear()));
    const job = await prisma.jobPosting.create({
      data: {
        ...req.body,
        code,
        closingDate: req.body.closingDate ? toUtcDateOnly(req.body.closingDate) : null,
      },
    });
    await recordAuditLog({
      req,
      action: 'JOB_CREATED',
      entityType: 'JobPosting',
      entityId: job.id,
      summary: `Created job posting "${job.title}" (${job.code}).`,
    });
    res.status(201).json({ success: true, data: job });
  })
);

router.patch(
  '/jobs/:id',
  requirePermission('recruitment:manage'),
  validate({ body: jobSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.closingDate) data.closingDate = toUtcDateOnly(data.closingDate);
    const job = await prisma.jobPosting.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: job });
  })
);

// Candidates
router.get(
  '/candidates',
  requirePermission('recruitment:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const where = {};
    if (req.query.jobPostingId) where.jobPostingId = String(req.query.jobPostingId);
    if (req.query.stage) where.stage = String(req.query.stage);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      where.OR = [
        { firstName: { contains: s, mode: 'insensitive' } },
        { lastName: { contains: s, mode: 'insensitive' } },
        { email: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [candidates, total] = await Promise.all([
      prisma.candidate.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          jobPosting: {
            select: { id: true, code: true, title: true, departmentId: true, designationId: true, employmentType: true },
          },
          interviews: {
            orderBy: { scheduledAt: 'desc' },
            include: { interviewer: { select: { id: true, firstName: true, lastName: true } } },
          },
          offer: true,
          convertedEmployee: { select: { id: true, employeeCode: true, status: true } },
        },
      }),
      prisma.candidate.count({ where }),
    ]);
    res.json({ success: true, data: candidates, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.post(
  '/candidates',
  requirePermission('recruitment:manage'),
  validate({ body: candidateSchema }),
  asyncHandler(async (req, res) => {
    const candidate = await prisma.candidate.create({
      data: { ...req.body, email: req.body.email.trim().toLowerCase() },
      include: { jobPosting: { select: { id: true, title: true } } },
    });
    res.status(201).json({ success: true, data: candidate });
  })
);

router.patch(
  '/candidates/:id',
  requirePermission('recruitment:manage'),
  validate({ body: candidateSchema.partial() }),
  asyncHandler(async (req, res) => {
    const candidate = await prisma.candidate.update({
      where: { id: req.params.id },
      data: req.body,
    });
    res.json({ success: true, data: candidate });
  })
);

// Interviews
router.post(
  '/interviews',
  requirePermission('recruitment:manage'),
  validate({ body: interviewSchema }),
  asyncHandler(async (req, res) => {
    const interview = await prisma.interview.create({
      data: {
        ...req.body,
        scheduledAt: new Date(req.body.scheduledAt),
      },
      include: { interviewer: { select: { id: true, firstName: true, lastName: true } } },
    });
    // Promote candidate stage to INTERVIEW if currently earlier
    await prisma.candidate.updateMany({
      where: { id: req.body.candidateId, stage: { in: ['APPLIED', 'SCREENING'] } },
      data: { stage: 'INTERVIEW' },
    });
    const cand = await prisma.candidate.findUnique({
      where: { id: req.body.candidateId },
      select: { firstName: true, email: true, jobPosting: { select: { title: true } } },
    });
    if (cand?.email) {
      queueEmail({
        toEmail: cand.email,
        recipientName: cand.firstName,
        templateKey: 'interview_scheduled',
        idempotencyKey: `int-sched:${interview.id}`,
        data: {
          roundName: interview.roundName,
          jobTitle: cand.jobPosting?.title || 'Role',
          scheduledAt: interview.scheduledAt.toISOString(),
          mode: interview.mode,
          durationMinutes: interview.durationMinutes,
          meetingLink: interview.meetingLink || '',
        },
      });
    }
    res.status(201).json({ success: true, data: interview });
  })
);

router.patch(
  '/interviews/:id',
  requirePermission('recruitment:manage'),
  validate({ body: interviewSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.scheduledAt) data.scheduledAt = new Date(data.scheduledAt);
    const interview = await prisma.interview.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: interview });
  })
);

// Offers
router.post(
  '/candidates/:id/offer',
  requirePermission('recruitment:manage'),
  validate({ body: offerSchema }),
  asyncHandler(async (req, res) => {
    const startDate = toUtcDateOnly(req.body.startDate);
    const expiresAt = req.body.expiresAt ? toUtcDateOnly(req.body.expiresAt) : null;
    if (!startDate) throw AppError.badRequest('Invalid offer start date');

    const offer = await prisma.$transaction(async (tx) => {
      const rec = await tx.jobOffer.upsert({
        where: { candidateId: req.params.id },
        update: {
          offeredSalary: req.body.offeredSalary,
          currency: req.body.currency,
          startDate,
          expiresAt,
          status: req.body.status,
          terms: req.body.terms,
          ...(req.body.status === 'SENT' ? { sentAt: new Date() } : {}),
          ...(req.body.status === 'ACCEPTED' || req.body.status === 'DECLINED'
            ? { respondedAt: new Date() }
            : {}),
        },
        create: {
          candidateId: req.params.id,
          offeredSalary: req.body.offeredSalary,
          currency: req.body.currency,
          startDate,
          expiresAt,
          status: req.body.status,
          terms: req.body.terms,
          sentAt: req.body.status === 'SENT' ? new Date() : null,
          respondedAt: req.body.status === 'ACCEPTED' ? new Date() : null,
        },
      });
      await tx.candidate.update({
        where: { id: req.params.id },
        data: { stage: 'OFFER' },
      });
      return rec;
    });

    if (req.body.status === 'SENT') {
      const cand = await prisma.candidate.findUnique({
        where: { id: req.params.id },
        select: { firstName: true, email: true, jobPosting: { select: { title: true } } },
      });
      if (cand?.email) {
        queueEmail({
          toEmail: cand.email,
          recipientName: cand.firstName,
          templateKey: 'candidate_offer',
          idempotencyKey: `offer-sent:${offer.id}:${offer.sentAt?.getTime() || Date.now()}`,
          data: {
            jobTitle: cand.jobPosting?.title || 'Role',
            status: offer.status,
            startDate: req.body.startDate,
          },
        });
      }
    }

    res.status(201).json({ success: true, data: offer });
  })
);

const hireSchema = z.object({
  startDate: z.string().min(8).optional(),
  password: z.string().min(8).optional(),
});

// One-click lifecycle handoff: Hire Candidate -> Create Employee + User + Shift + Quotas + Onboarding Plan
router.post(
  '/candidates/:id/hire',
  requirePermission('recruitment:manage'),
  validate({ body: hireSchema }),
  asyncHandler(async (req, res) => {
    const candidate = await prisma.candidate.findUnique({
      where: { id: req.params.id },
      include: { jobPosting: true, offer: true },
    });
    if (!candidate) throw AppError.notFound('Candidate not found');
    if (candidate.convertedEmployeeId) {
      throw AppError.conflict('Candidate has already been converted to an employee');
    }

    const existingEmp = await prisma.employee.findUnique({
      where: { email: candidate.email.toLowerCase() },
    });
    if (existingEmp) {
      throw AppError.conflict(`An employee with email ${candidate.email} already exists (${existingEmp.employeeCode}).`);
    }

    const joinDate = req.body?.startDate
      ? toUtcDateOnly(req.body.startDate)
      : candidate.offer?.startDate || toUtcDateOnly(new Date());

    const result = await prisma.$transaction(async (tx) => {
      const employeeCode = await nextEmployeeCode(tx);

      const employee = await tx.employee.create({
        data: {
          employeeCode,
          firstName: candidate.firstName,
          lastName: candidate.lastName,
          email: candidate.email.toLowerCase(),
          phone: candidate.phone,
          employmentType: candidate.jobPosting.employmentType,
          status: 'PREBOARDING',
          joinDate,
          workLocation: candidate.jobPosting.location,
          departmentId: candidate.jobPosting.departmentId,
          designationId: candidate.jobPosting.designationId,
          managerId: candidate.jobPosting.hiringManagerId,
        },
      });

      const passwordHash = await hashPassword(req.body?.password || 'Password@123');
      const user = await tx.user.create({
        data: { email: employee.email, passwordHash, employeeId: employee.id, isActive: true },
      });
      const defaultRole = await tx.role.findUnique({ where: { slug: 'employee' } });
      if (defaultRole) {
        await tx.userRole.create({ data: { userId: user.id, roleId: defaultRole.id } });
      }

      const defaultShift = await tx.shift.findFirst({ where: { isDefault: true, isActive: true } });
      if (defaultShift) {
        await tx.shiftAssignment.create({
          data: { employeeId: employee.id, shiftId: defaultShift.id, effectiveFrom: joinDate },
        });
      }

      await initializeEmployeeLeaveQuotas(employee.id, joinDate.getUTCFullYear(), tx);

      // Monthly salary from annual offer
      if (candidate.offer?.offeredSalary) {
        const monthlyBase = Math.round((candidate.offer.offeredSalary / 12) * 100) / 100;
        const comps = await tx.salaryComponent.findMany({ where: { isActive: true } });
        await tx.employeeSalary.create({
          data: {
            employeeId: employee.id,
            effectiveFrom: joinDate,
            baseSalary: monthlyBase,
            currency: candidate.offer.currency || 'USD',
            isActive: true,
            components: { create: comps.map((c) => ({ componentId: c.id, value: c.defaultValue })) },
          },
        });
      }

      // Create initial employment cycle (#1)
      const cycle = await tx.employmentCycle.create({
        data: {
          employeeId: employee.id,
          cycleNumber: 1,
          employmentType: employee.employmentType,
          joinDate,
          status: 'ACTIVE',
          rehireEligible: true,
        },
      });

      // Create onboarding plan from default template
      const template = await tx.checklistTemplate.findFirst({
        where: { type: 'ONBOARDING', isDefault: true, isActive: true, deletedAt: null },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      const plan = await tx.onboardingPlan.create({
        data: {
          employeeId: employee.id,
          employmentCycleId: cycle.id,
          templateId: template?.id || null,
          startDate: joinDate,
          targetCompletionDate: addUtcDays(joinDate, 14),
          status: 'IN_PROGRESS',
          notes: `Auto-created from hired candidate for ${candidate.jobPosting.title}.`,
          tasks: template
            ? {
                create: template.items.map((item) => ({
                  title: item.title,
                  description: item.description,
                  category: item.category,
                  dueDate: addUtcDays(joinDate, item.dueOffsetDays),
                  isMandatory: item.isMandatory,
                  sortOrder: item.sortOrder,
                })),
              }
            : undefined,
        },
        include: { tasks: true },
      });

      await tx.candidate.update({
        where: { id: candidate.id },
        data: { stage: 'HIRED', convertedEmployeeId: employee.id },
      });

      if (candidate.offer) {
        await tx.jobOffer.update({
          where: { id: candidate.offer.id },
          data: { status: 'ACCEPTED', respondedAt: candidate.offer.respondedAt || new Date() },
        });
      }

      // Auto-decrement open positions and close requisition when filled
      if (candidate.jobPosting.openPositions > 1) {
        await tx.jobPosting.update({
          where: { id: candidate.jobPosting.id },
          data: { openPositions: candidate.jobPosting.openPositions - 1 },
        });
      } else if (candidate.jobPosting.status === 'OPEN') {
        await tx.jobPosting.update({
          where: { id: candidate.jobPosting.id },
          data: { openPositions: 0, status: 'CLOSED' },
        });
      }

      return { employee, onboardingPlan: plan };
    });

    await recordAuditLog({
      req,
      action: 'CANDIDATE_HIRED_TO_ONBOARDING',
      entityType: 'Candidate',
      entityId: candidate.id,
      summary: `Hired ${candidate.firstName} ${candidate.lastName} -> created ${result.employee.employeeCode} (PREBOARDING) & onboarding plan.`,
    });

    res.status(201).json({ success: true, data: result });
  })
);

export default router;
