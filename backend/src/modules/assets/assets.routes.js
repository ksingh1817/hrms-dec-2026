import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { toUtcDateOnly } from '../../utils/dates.js';
import { recordAuditLog } from '../../utils/audit.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission, requireAnyPermission, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const categorySchema = z.object({
  name: z.string().min(2).max(80),
  code: z.string().min(2).max(20),
  description: z.string().max(300).optional().nullable(),
  requiresSerial: z.boolean().optional().default(true),
  depreciationMonths: z.number().int().min(1).max(240).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

const assetSchema = z.object({
  assetTag: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  brand: z.string().max(80).optional().nullable(),
  model: z.string().max(80).optional().nullable(),
  serialNumber: z.string().max(100).optional().nullable(),
  categoryId: z.string().uuid(),
  purchaseDate: z.string().optional().nullable(),
  purchaseCost: z.number().min(0).optional().default(0),
  currency: z.string().max(5).optional().default('USD'),
  warrantyExpiry: z.string().optional().nullable(),
  condition: z.enum(['NEW', 'GOOD', 'FAIR', 'DAMAGED', 'LOST', 'RETIRED']).optional().default('NEW'),
  status: z.enum(['AVAILABLE', 'ALLOCATED', 'UNDER_MAINTENANCE', 'RETURN_PENDING', 'LOST', 'RETIRED']).optional().default('AVAILABLE'),
  location: z.string().max(120).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

const allocateSchema = z.object({
  employeeId: z.string().uuid(),
  expectedReturnDate: z.string().optional().nullable(),
  allocationCondition: z.enum(['NEW', 'GOOD', 'FAIR', 'DAMAGED']).optional().default('GOOD'),
  accessories: z.string().max(300).optional().nullable(),
  allocationNotes: z.string().max(400).optional().nullable(),
});

const submissionRequestSchema = z.object({
  submissionNote: z.string().max(400).optional().nullable(),
});

const acceptSubmissionSchema = z.object({
  returnCondition: z.enum(['NEW', 'GOOD', 'FAIR', 'DAMAGED', 'LOST']),
  returnNotes: z.string().max(500).optional().nullable(),
  damageFee: z.number().min(0).optional().default(0),
  nextAssetStatus: z.enum(['AVAILABLE', 'UNDER_MAINTENANCE', 'LOST', 'RETIRED']).optional(),
});

// Summary / KPIs
router.get(
  '/summary',
  requireAnyPermission('assets:read_all', 'assets:manage'),
  asyncHandler(async (_req, res) => {
    const [byStatus, pendingSubmissions, categories] = await Promise.all([
      prisma.asset.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.assetAllocation.count({ where: { status: 'SUBMISSION_PENDING' } }),
      prisma.assetCategory.count({ where: { isActive: true } }),
    ]);
    const counts = Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]));
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    res.json({
      success: true,
      data: {
        total,
        available: counts.AVAILABLE || 0,
        allocated: counts.ALLOCATED || 0,
        returnPending: counts.RETURN_PENDING || 0,
        maintenance: counts.UNDER_MAINTENANCE || 0,
        lostOrRetired: (counts.LOST || 0) + (counts.RETIRED || 0),
        pendingSubmissions,
        categories,
      },
    });
  })
);

// Categories
router.get(
  '/categories',
  requireAnyPermission('assets:read_own', 'assets:read_all', 'assets:manage'),
  asyncHandler(async (_req, res) => {
    const list = await prisma.assetCategory.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { assets: true } } },
    });
    res.json({ success: true, data: list });
  })
);

router.post(
  '/categories',
  requirePermission('assets:manage'),
  validate({ body: categorySchema }),
  asyncHandler(async (req, res) => {
    const cat = await prisma.assetCategory.create({
      data: { ...req.body, code: req.body.code.toUpperCase() },
    });
    res.status(201).json({ success: true, data: cat });
  })
);

router.patch(
  '/categories/:id',
  requirePermission('assets:manage'),
  validate({ body: categorySchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.code) data.code = data.code.toUpperCase();
    const cat = await prisma.assetCategory.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: cat });
  })
);

router.delete(
  '/categories/:id',
  requirePermission('assets:manage'),
  asyncHandler(async (req, res) => {
    const used = await prisma.asset.count({ where: { categoryId: req.params.id } });
    if (used > 0) throw AppError.badRequest('Cannot delete category containing assets');
    await prisma.assetCategory.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: 'Category deleted' });
  })
);

// Inventory CRUD
router.get(
  '/',
  requireAnyPermission('assets:read_all', 'assets:manage'),
  asyncHandler(async (req, res) => {
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.categoryId) where.categoryId = String(req.query.categoryId);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      where.OR = [
        { assetTag: { contains: s, mode: 'insensitive' } },
        { name: { contains: s, mode: 'insensitive' } },
        { serialNumber: { contains: s, mode: 'insensitive' } },
        { brand: { contains: s, mode: 'insensitive' } },
      ];
    }

    const assets = await prisma.asset.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      include: {
        category: true,
        allocations: {
          where: { status: { in: ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'] } },
          take: 1,
          include: {
            employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    res.json({
      success: true,
      data: assets.map((a) => ({
        ...a,
        activeAllocation: a.allocations[0] || null,
      })),
    });
  })
);

router.post(
  '/',
  requirePermission('assets:manage'),
  validate({ body: assetSchema }),
  asyncHandler(async (req, res) => {
    const category = await prisma.assetCategory.findUnique({ where: { id: req.body.categoryId } });
    if (!category) throw AppError.badRequest('Asset category not found');
    if (category.requiresSerial && !req.body.serialNumber) {
      throw AppError.badRequest(`Serial number is required for ${category.name} assets`);
    }

    const asset = await prisma.asset.create({
      data: {
        ...req.body,
        assetTag: req.body.assetTag.toUpperCase(),
        serialNumber: req.body.serialNumber || null,
        purchaseDate: req.body.purchaseDate ? toUtcDateOnly(req.body.purchaseDate) : null,
        warrantyExpiry: req.body.warrantyExpiry ? toUtcDateOnly(req.body.warrantyExpiry) : null,
      },
      include: { category: true },
    });

    await recordAuditLog({
      req,
      action: 'ASSET_CREATED',
      entityType: 'Asset',
      entityId: asset.id,
      summary: `Registered asset ${asset.assetTag} (${asset.name}).`,
    });

    res.status(201).json({ success: true, data: asset });
  })
);

router.patch(
  '/:id',
  requirePermission('assets:manage'),
  validate({ body: assetSchema.partial() }),
  asyncHandler(async (req, res) => {
    const existing = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!existing) throw AppError.notFound('Asset not found');
    if (req.body.status === 'RETIRED' && ['ALLOCATED', 'RETURN_PENDING'].includes(existing.status)) {
      throw AppError.badRequest('Submit/return the asset before retiring it');
    }

    const data = { ...req.body };
    if (data.assetTag) data.assetTag = data.assetTag.toUpperCase();
    if (data.purchaseDate) data.purchaseDate = toUtcDateOnly(data.purchaseDate);
    if (data.warrantyExpiry) data.warrantyExpiry = toUtcDateOnly(data.warrantyExpiry);

    const updated = await prisma.asset.update({
      where: { id: existing.id },
      data,
      include: { category: true },
    });
    res.json({ success: true, data: updated });
  })
);

router.delete(
  '/:id',
  requirePermission('assets:manage'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.asset.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { allocations: true } } },
    });
    if (!existing) throw AppError.notFound('Asset not found');
    if (['ALLOCATED', 'RETURN_PENDING'].includes(existing.status)) {
      throw AppError.badRequest('Cannot delete an allocated asset; accept its submission first');
    }
    if (existing._count.allocations > 0) {
      throw AppError.badRequest('Assets with custody history cannot be deleted; mark status as RETIRED instead');
    }
    await prisma.asset.delete({ where: { id: existing.id } });
    res.json({ success: true, message: 'Asset deleted' });
  })
);

// Allocations & Submissions
router.get(
  '/allocations',
  requireAnyPermission('assets:read_own', 'assets:read_all', 'assets:manage'),
  asyncHandler(async (req, res) => {
    const canReadAll = hasPermission(req.user, 'assets:read_all') || hasPermission(req.user, 'assets:manage');
    const where = {};
    if (!canReadAll || req.query.scope === 'me') {
      if (!req.user.employeeId) return res.json({ success: true, data: [] });
      where.employeeId = req.user.employeeId;
    } else if (req.query.employeeId) {
      where.employeeId = String(req.query.employeeId);
    }
    if (req.query.status) where.status = String(req.query.status);

    const allocations = await prisma.assetAllocation.findMany({
      where,
      orderBy: [{ allocatedAt: 'desc' }],
      include: {
        asset: { include: { category: true } },
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
            status: true,
            department: { select: { name: true } },
          },
        },
        allocatedBy: { select: { firstName: true, lastName: true } },
        receivedBy: { select: { firstName: true, lastName: true } },
      },
    });
    res.json({ success: true, data: allocations });
  })
);

// Allocate asset atomically (prevents double-allocation race conditions!)
router.post(
  '/:id/allocate',
  requirePermission('assets:manage'),
  validate({ body: allocateSchema }),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUnique({ where: { id: req.body.employeeId } });
    if (!employee) throw AppError.notFound('Employee not found');
    if (['EXITED', 'TERMINATED'].includes(employee.status)) {
      throw AppError.badRequest('Cannot allocate assets to an exited or terminated employee');
    }

    const result = await prisma.$transaction(async (tx) => {
      const updatedAsset = await tx.asset.updateMany({
        where: { id: req.params.id, status: 'AVAILABLE' },
        data: { status: 'ALLOCATED', condition: req.body.allocationCondition },
      });
      if (updatedAsset.count !== 1) {
        const exists = await tx.asset.findUnique({ where: { id: req.params.id } });
        if (!exists) throw AppError.notFound('Asset not found');
        throw AppError.conflict(`Asset ${exists.assetTag} is currently ${exists.status} and cannot be allocated.`);
      }

      const allocation = await tx.assetAllocation.create({
        data: {
          assetId: req.params.id,
          employeeId: employee.id,
          allocatedById: req.user.employeeId || null,
          expectedReturnDate: req.body.expectedReturnDate ? toUtcDateOnly(req.body.expectedReturnDate) : null,
          allocationCondition: req.body.allocationCondition,
          accessories: req.body.accessories || null,
          allocationNotes: req.body.allocationNotes || null,
          status: 'ALLOCATED',
        },
        include: { asset: true, employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
      });
      return allocation;
    });

    await recordAuditLog({
      req,
      action: 'ASSET_ALLOCATED',
      entityType: 'AssetAllocation',
      entityId: result.id,
      summary: `Allocated ${result.asset.assetTag} (${result.asset.name}) to ${employee.firstName} ${employee.lastName}.`,
    });

    res.status(201).json({ success: true, data: result });
  })
);

// Employee acknowledges receipt of allocated asset
router.post(
  '/allocations/:allocationId/acknowledge',
  requireAnyPermission('assets:read_own', 'assets:manage'),
  asyncHandler(async (req, res) => {
    const alloc = await prisma.assetAllocation.findUnique({
      where: { id: req.params.allocationId },
      include: { asset: true },
    });
    if (!alloc) throw AppError.notFound('Allocation not found');
    if (alloc.employeeId !== req.user.employeeId && !hasPermission(req.user, 'assets:manage')) {
      throw AppError.forbidden('You can only acknowledge your own allocated assets');
    }
    if (alloc.status !== 'ALLOCATED') {
      throw AppError.badRequest(`Allocation is already ${alloc.status}`);
    }

    const updated = await prisma.assetAllocation.update({
      where: { id: alloc.id },
      data: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date() },
    });

    await recordAuditLog({
      req,
      action: 'ASSET_ACKNOWLEDGED',
      entityType: 'AssetAllocation',
      entityId: alloc.id,
      summary: `Acknowledged receipt of ${alloc.asset.assetTag}.`,
    });

    res.json({ success: true, data: updated });
  })
);

// Employee initiates asset submission / return
router.post(
  '/allocations/:allocationId/request-submission',
  requireAnyPermission('assets:read_own', 'assets:manage'),
  validate({ body: submissionRequestSchema }),
  asyncHandler(async (req, res) => {
    const alloc = await prisma.assetAllocation.findUnique({
      where: { id: req.params.allocationId },
      include: { asset: true },
    });
    if (!alloc) throw AppError.notFound('Allocation not found');
    if (alloc.employeeId !== req.user.employeeId && !hasPermission(req.user, 'assets:manage')) {
      throw AppError.forbidden('You can only initiate return for your own assets');
    }
    if (!['ALLOCATED', 'ACKNOWLEDGED'].includes(alloc.status)) {
      throw AppError.badRequest(`Cannot request submission from status ${alloc.status}`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.asset.update({
        where: { id: alloc.assetId },
        data: { status: 'RETURN_PENDING' },
      });
      return tx.assetAllocation.update({
        where: { id: alloc.id },
        data: {
          status: 'SUBMISSION_PENDING',
          submissionRequestedAt: new Date(),
          submissionNote: req.body.submissionNote || null,
        },
      });
    });

    await recordAuditLog({
      req,
      action: 'ASSET_SUBMISSION_REQUESTED',
      entityType: 'AssetAllocation',
      entityId: alloc.id,
      summary: `Requested submission/return for ${alloc.asset.assetTag}.`,
    });

    res.json({ success: true, data: updated });
  })
);

// IT/HR inspects & accepts asset submission / return
router.post(
  '/allocations/:allocationId/submit',
  requirePermission('assets:manage'),
  validate({ body: acceptSubmissionSchema }),
  asyncHandler(async (req, res) => {
    const alloc = await prisma.assetAllocation.findUnique({
      where: { id: req.params.allocationId },
      include: { asset: true, employee: true },
    });
    if (!alloc) throw AppError.notFound('Allocation not found');
    if (!['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'].includes(alloc.status)) {
      throw AppError.badRequest(`Allocation is already finalized (${alloc.status})`);
    }

    const { returnCondition, returnNotes, damageFee = 0, nextAssetStatus } = req.body;
    const derivedStatus =
      nextAssetStatus ||
      (returnCondition === 'LOST'
        ? 'LOST'
        : returnCondition === 'DAMAGED'
          ? 'UNDER_MAINTENANCE'
          : 'AVAILABLE');
    const finalAllocStatus = returnCondition === 'LOST' ? 'LOST_REPORTED' : 'SUBMITTED';

    const updated = await prisma.$transaction(async (tx) => {
      await tx.asset.update({
        where: { id: alloc.assetId },
        data: {
          status: derivedStatus,
          condition: returnCondition,
        },
      });
      return tx.assetAllocation.update({
        where: { id: alloc.id },
        data: {
          status: finalAllocStatus,
          submittedAt: new Date(),
          receivedById: req.user.employeeId || null,
          returnCondition,
          returnNotes: returnNotes || null,
          damageFee,
        },
        include: { asset: true },
      });
    });

    await recordAuditLog({
      req,
      action: returnCondition === 'DAMAGED' || returnCondition === 'LOST' ? 'ASSET_DAMAGED_OR_LOST' : 'ASSET_SUBMITTED',
      entityType: 'AssetAllocation',
      entityId: alloc.id,
      summary: `Accepted submission of ${alloc.asset.assetTag} from ${alloc.employee.firstName} ${alloc.employee.lastName} (${returnCondition}${damageFee > 0 ? `, fee: ${damageFee}` : ''}) -> ${derivedStatus}.`,
    });

    res.json({ success: true, data: updated });
  })
);

export default router;
