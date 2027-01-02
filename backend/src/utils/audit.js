import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

export async function recordAuditLog({
  req = null,
  userId = null,
  actorEmail = null,
  action,
  entityType,
  entityId = null,
  summary,
  metadata = null,
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: userId ?? req?.user?.id ?? null,
        actorEmail: actorEmail ?? req?.user?.email ?? null,
        action,
        entityType,
        entityId: entityId ? String(entityId) : null,
        summary,
        metadata: metadata ?? undefined,
        ipAddress: req?.ip ?? req?.socket?.remoteAddress ?? null,
      },
    });
  } catch (err) {
    logger.warn({ err, category: 'audit', action, entityType, entityId }, 'Audit log write failed');
  }
}
