import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/jwt.js';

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

    req.user = {
      id: user.id,
      email: user.email,
      employeeId: user.employeeId,
      employee: user.employee,
      roles,
      roleSlugs: roles.map((r) => r.slug),
      permissions: [...permissionsSet],
      isSuperAdmin: roles.some((r) => r.slug === 'super-admin'),
    };

    next();
  } catch (err) {
    next(err);
  }
}
