import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { recordAuditLog } from '../../utils/audit.js';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  createSignedUploadParams,
  deleteFileAsset,
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
} from '../../services/storageService.js';
import { authenticate } from '../../middleware/auth.js';
import { hasPermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
});

const signSchema = z.object({
  category: z.enum([
    'PROFILE_PHOTO', 'RESUME', 'EMPLOYEE_DOC', 'CANDIDATE_RESUME',
    'ONBOARDING_DOC', 'OFFBOARDING_DOC', 'ASSET_PHOTO', 'EXPENSE_RECEIPT',
    'GENERATED_PDF', 'ATTACHMENT',
  ]).optional().default('ATTACHMENT'),
});

router.get(
  '/status',
  asyncHandler(async (_req, res) => {
    res.json({
      success: true,
      data: {
        provider: 'cloudinary',
        configured: isCloudinaryConfigured(),
        maxFileBytes: MAX_FILE_BYTES,
        maxImageBytes: MAX_IMAGE_BYTES,
        allowedMimeTypes: [...ALLOWED_MIME_TYPES],
      },
    });
  })
);

router.post(
  '/sign',
  validate({ body: signSchema }),
  asyncHandler(async (req, res) => {
    const params = createSignedUploadParams({ category: req.body.category });
    res.json({ success: true, data: params });
  })
);

router.post(
  '/upload',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw AppError.badRequest('File field "file" is required (multipart/form-data).');
    }

    const category = String(req.body.category || 'ATTACHMENT').toUpperCase();
    const validCategories = new Set([
      'PROFILE_PHOTO', 'RESUME', 'EMPLOYEE_DOC', 'CANDIDATE_RESUME',
      'ONBOARDING_DOC', 'OFFBOARDING_DOC', 'ASSET_PHOTO', 'EXPENSE_RECEIPT',
      'GENERATED_PDF', 'ATTACHMENT',
    ]);
    const safeCategory = validCategories.has(category) ? category : 'ATTACHMENT';
    const entityType = String(req.body.entityType || 'General').slice(0, 60);
    const entityId = req.body.entityId ? String(req.body.entityId).slice(0, 80) : null;

    const asset = await uploadBufferToCloudinary({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      category: safeCategory,
      entityType,
      entityId,
      uploadedById: req.user.id,
      isPublic: safeCategory === 'PROFILE_PHOTO',
    });

    await recordAuditLog({
      req,
      action: 'FILE_UPLOADED',
      entityType: 'FileAsset',
      entityId: asset.id,
      summary: `Uploaded ${asset.originalName} (${asset.category}, ${Math.round(asset.bytes / 1024)} KB) to Cloudinary.`,
    });

    res.status(201).json({ success: true, data: asset });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100);
    const canReadAll = hasPermission(req.user, 'employees:manage') || hasPermission(req.user, 'audit:read') || hasPermission(req.user, 'assets:manage');
    const where = { deletedAt: null };
    if (!canReadAll) {
      where.uploadedById = req.user.id;
    }
    if (req.query.category) where.category = String(req.query.category);
    if (req.query.entityType) where.entityType = String(req.query.entityType);
    if (req.query.entityId) where.entityId = String(req.query.entityId);

    const [items, total] = await Promise.all([
      prisma.fileAsset.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      prisma.fileAsset.count({ where }),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(total, page, limit) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.fileAsset.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.deletedAt) throw AppError.notFound('File not found');
    const canDeleteAny = hasPermission(req.user, 'employees:manage') || hasPermission(req.user, 'roles:manage');
    if (!canDeleteAny && existing.uploadedById !== req.user.id) {
      throw AppError.forbidden('You can only delete files you uploaded');
    }
    const deleted = await deleteFileAsset(existing.id);
    await recordAuditLog({
      req,
      action: 'FILE_DELETED',
      entityType: 'FileAsset',
      entityId: existing.id,
      summary: `Deleted file asset "${existing.originalName}" (${existing.category}).`,
    });
    res.json({ success: true, data: deleted });
  })
);

export default router;
