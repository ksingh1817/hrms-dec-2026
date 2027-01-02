import { randomUUID } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/csv',
  'text/plain',
]);

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

let configured = false;

function ensureConfigured() {
  if (!env.cloudinary?.enabled || !env.cloudinary.cloudName || !env.cloudinary.apiKey || !env.cloudinary.apiSecret) {
    throw AppError.badRequest(
      'Cloudinary is not configured. Set CLOUDINARY_URL (or CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) in backend/.env.'
    );
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true,
    });
    configured = true;
  }
}

export function isCloudinaryConfigured() {
  return Boolean(env.cloudinary?.enabled && env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret);
}

export function validateUploadFile({ mimeType, bytes }) {
  if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
    throw AppError.badRequest(`Unsupported file type: ${mimeType || 'unknown'}. Allowed: JPEG, PNG, WebP, PDF, DOC, DOCX, CSV, TXT.`);
  }
  const isImage = mimeType.startsWith('image/');
  const limit = isImage ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > limit) {
    throw AppError.badRequest(`File size must be between 1 byte and ${isImage ? '5 MB (images)' : '10 MB'}.`);
  }
  return isImage ? 'image' : 'raw';
}

function sanitizeFilenameBase(name = 'file') {
  return String(name)
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48) || 'file';
}

export function uploadBufferToCloudinary({
  buffer,
  originalName,
  mimeType,
  category = 'ATTACHMENT',
  entityType = 'General',
  entityId = null,
  uploadedById = null,
  isPublic = false,
}) {
  ensureConfigured();
  const resourceType = validateUploadFile({ mimeType, bytes: buffer?.length || 0 });
  const folder = `${env.cloudinary.folder}/${String(category).toLowerCase()}`;
  const publicId = `${folder}/${sanitizeFilenameBase(originalName)}_${randomUUID().slice(0, 8)}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: resourceType,
        type: isPublic ? 'upload' : 'upload',
        overwrite: false,
      },
      async (err, result) => {
        if (err) {
          logger.error({ err, category: 'storage', fileCategory: category }, 'Cloudinary upload failed');
          return reject(AppError.badRequest(`File upload failed: ${err.message || 'Cloudinary error'}`));
        }
        try {
          const asset = await prisma.fileAsset.create({
            data: {
              publicId: result.public_id,
              resourceType: result.resource_type || resourceType,
              format: result.format || null,
              originalName: String(originalName || 'file').slice(0, 200),
              mimeType,
              bytes: result.bytes || buffer.length,
              secureUrl: result.secure_url,
              category,
              entityType,
              entityId: entityId || null,
              uploadedById: uploadedById || null,
              isPublic: Boolean(isPublic),
            },
          });
          resolve(asset);
        } catch (dbErr) {
          reject(dbErr);
        }
      }
    );
    stream.end(buffer);
  });
}

export function createSignedUploadParams({ category = 'ATTACHMENT' } = {}) {
  ensureConfigured();
  const timestamp = Math.round(Date.now() / 1000);
  const folder = `${env.cloudinary.folder}/${String(category).toLowerCase()}`;
  const paramsToSign = { folder, timestamp };
  const signature = cloudinary.utils.api_sign_request(paramsToSign, env.cloudinary.apiSecret);
  // Never expose apiSecret to frontend!
  return {
    cloudName: env.cloudinary.cloudName,
    apiKey: env.cloudinary.apiKey,
    folder,
    timestamp,
    signature,
    maxBytes: MAX_FILE_BYTES,
  };
}

export async function deleteFileAsset(id) {
  const existing = await prisma.fileAsset.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) throw AppError.notFound('File not found');

  if (isCloudinaryConfigured()) {
    ensureConfigured();
    try {
      await cloudinary.uploader.destroy(existing.publicId, { resource_type: existing.resourceType || 'raw' });
    } catch (err) {
      logger.warn({ err, category: 'storage', fileId: existing.id }, 'Cloudinary destroy warning');
    }
  }

  return prisma.fileAsset.update({
    where: { id: existing.id },
    data: { deletedAt: new Date() },
  });
}
