import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/jwt.js';

const AUTH_CACHE_TTL_MS = 30_000;
const authCache = new Map();

export function invalidateAuthCache(userId = null) {
  if (userId) authCache.delete(userId);
  else authCache.clear();
}

export async function authenticate(req, _res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return next(AppError.unauthorized('Missing or malformed Authorization header'));
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return next(AppError.unauthorized('Access token is required'));
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      return next(AppError.unauthorized('Invalid or expired access token'));
    }

    const cached = authCache.get(decoded.sub);
    let userPayload;
    if (cached && cached.expiresAt > Date.now()) {
      userPayload = cached.payload;
    } else {
      const user = await prisma.user.findUnique({
        where: { id: decoded.sub },
        include: {
          employee: {
            include: {
              department: { select: { id: true, name: true, code: true } },
              designation: { select: { id: true, title: true, code: true } },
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

      if (!user || !user.isActive) {
        authCache.delete(decoded.sub);
        return next(AppError.unauthorized('User account is inactive or no longer exists'));
      }

      const roles = user.roles.map((ur) => ({
        id: ur.role.id,
        name: ur.role.name,
        slug: ur.role.slug,
      }));

      const permissionsSet = new Set();
      for (const ur of user.roles) {
        for (const rp of ur.role.permissions) {
          permissionsSet.add(rp.permission.code);
        }
      }

      userPayload = {
        id: user.id,
        email: user.email,
        isActive: user.isActive,
        passwordChangedAtMs: user.passwordChangedAt ? user.passwordChangedAt.getTime() : 0,
        employeeId: user.employeeId,
        employee: user.employee,
        roles,
        roleSlugs: roles.map((r) => r.slug),
        permissions: [...permissionsSet],
        isSuperAdmin: roles.some((r) => r.slug === 'super-admin'),
      };

      authCache.set(decoded.sub, {
        payload: userPayload,
        expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
      });
    }

    // Reject access tokens issued before the user's most recent password change
    if (userPayload.passwordChangedAtMs && decoded.iat) {
      const tokenIssuedMs = decoded.iat * 1000;
      if (tokenIssuedMs + 1000 < userPayload.passwordChangedAtMs) {
        return next(AppError.unauthorized('Session invalidated due to password change. Please sign in again.'));
      }
    }

    req.user = userPayload;
    return next();
  } catch (err) {
    return next(err);
  }
}
