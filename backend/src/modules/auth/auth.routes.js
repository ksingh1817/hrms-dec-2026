import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { comparePassword, hashPassword } from '../../utils/password.js';
import {
  hashToken,
  parseDurationMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../utils/jwt.js';
import { recordAuditLog } from '../../utils/audit.js';
import { logAuthEvent } from '../../config/logger.js';
import { authenticate, invalidateAuthCache } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

async function buildUserPayload(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      employee: {
        include: {
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, title: true, code: true } },
          manager: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      },
      roles: {
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: true },
              },
            },
          },
        },
      },
    },
  });

  if (!user) return null;

  const roles = user.roles.map((ur) => ({
    id: ur.role.id,
    name: ur.role.name,
    slug: ur.role.slug,
  }));
  const permissions = [
    ...new Set(
      user.roles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.code))
    ),
  ];

  return {
    id: user.id,
    email: user.email,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
    employeeId: user.employeeId,
    employee: user.employee,
    roles,
    permissions,
    isSuperAdmin: roles.some((r) => r.slug === 'super-admin'),
  };
}

async function issueTokens(user, req) {
  const accessToken = signAccessToken({ sub: user.id, email: user.email });
  const refreshToken = signRefreshToken({ sub: user.id });
  const expiresAt = new Date(Date.now() + parseDurationMs(env.jwtRefreshExpiresIn));

  await prisma.refreshToken.create({
    data: {
      tokenHash: hashToken(refreshToken),
      userId: user.id,
      expiresAt,
      userAgent: req.get('user-agent') || null,
      ipAddress: req.ip || null,
    },
  });

  return { accessToken, refreshToken };
}

router.post(
  '/login',
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const email = req.body.email.trim().toLowerCase();
    const { password } = req.body;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      throw AppError.unauthorized('Invalid email or password');
    }

    const valid = await comparePassword(password, user.passwordHash);
    if (!valid) {
      throw AppError.unauthorized('Invalid email or password');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await issueTokens(user, req);
    const profile = await buildUserPayload(user.id);

    await recordAuditLog({
      req,
      userId: user.id,
      actorEmail: user.email,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      summary: `${user.email} signed in.`,
    });
    logAuthEvent('login_success', { userId: user.id });

    res.json({
      success: true,
      data: {
        ...tokens,
        user: profile,
      },
    });
  })
);

router.post(
  '/refresh',
  validate({ body: refreshSchema }),
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body;

    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      throw AppError.unauthorized('Invalid or expired refresh token');
    }

    const tokenHash = hashToken(refreshToken);
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored) {
      throw AppError.unauthorized('Refresh token not recognized');
    }

    // Reuse detection: if an already-revoked token is replayed, revoke all user sessions
    if (stored.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      invalidateAuthCache(stored.userId);
      await recordAuditLog({
        req,
        userId: stored.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        entityType: 'User',
        entityId: stored.userId,
        summary: 'Detected revoked refresh token replay; revoked all active sessions.',
      });
      logAuthEvent('refresh_reuse_detected', { userId: stored.userId }, 'warn');
      throw AppError.unauthorized('Refresh token reuse detected. All sessions have been revoked.');
    }

    if (stored.expiresAt < new Date()) {
      throw AppError.unauthorized('Refresh token has expired');
    }

    const user = await prisma.user.findUnique({ where: { id: decoded.sub } });
    if (!user || !user.isActive) {
      throw AppError.unauthorized('Account is inactive');
    }

    // Rotate refresh token atomically with conditional revokedAt: null guard
    const newAccessToken = signAccessToken({ sub: user.id, email: user.email });
    const newRefreshToken = signRefreshToken({ sub: user.id });
    const newHash = hashToken(newRefreshToken);
    const expiresAt = new Date(Date.now() + parseDurationMs(env.jwtRefreshExpiresIn));

    await prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedByToken: newHash },
      });
      if (revoked.count !== 1) {
        throw AppError.unauthorized('Refresh token was already consumed');
      }
      await tx.refreshToken.create({
        data: {
          tokenHash: newHash,
          userId: user.id,
          expiresAt,
          userAgent: req.get('user-agent') || null,
          ipAddress: req.ip || null,
        },
      });
    });

    const profile = await buildUserPayload(user.id);
    res.json({
      success: true,
      data: {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
        user: profile,
      },
    });
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const refreshToken = req.body?.refreshToken;
    if (typeof refreshToken === 'string' && refreshToken.length > 0) {
      const updated = await prisma.refreshToken.findFirst({
        where: { tokenHash: hashToken(refreshToken), revokedAt: null },
        select: { id: true, userId: true },
      });
      if (updated) {
        await prisma.refreshToken.update({
          where: { id: updated.id },
          data: { revokedAt: new Date() },
        });
        await recordAuditLog({
          req,
          userId: updated.userId,
          action: 'AUTH_LOGOUT',
          entityType: 'User',
          entityId: updated.userId,
          summary: 'User signed out and revoked refresh token.',
        });
      }
    }
    res.json({ success: true, message: 'Signed out successfully' });
  })
);

router.post(
  '/logout-all',
  authenticate,
  asyncHandler(async (req, res) => {
    await prisma.refreshToken.updateMany({
      where: { userId: req.user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    invalidateAuthCache(req.user.id);
    await recordAuditLog({
      req,
      action: 'AUTH_LOGOUT_ALL',
      entityType: 'User',
      entityId: req.user.id,
      summary: `${req.user.email} revoked all active sessions.`,
    });
    logAuthEvent('logout_all', { userId: req.user.id });
    res.json({ success: true, message: 'All active sessions revoked' });
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const profile = await buildUserPayload(req.user.id);
    res.json({ success: true, data: profile });
  })
);

router.post(
  '/change-password',
  authenticate,
  validate({ body: changePasswordSchema }),
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    const matches = await comparePassword(currentPassword, user.passwordHash);
    if (!matches) {
      throw AppError.badRequest('Current password is incorrect');
    }

    const newHash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash, passwordChangedAt: new Date() },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    invalidateAuthCache(user.id);

    await recordAuditLog({
      req,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
      summary: `${user.email} changed their password and revoked existing refresh tokens.`,
    });
    logAuthEvent('password_changed', { userId: user.id });

    res.json({ success: true, message: 'Password updated successfully. Please sign in again on other devices.' });
  })
);

export default router;
