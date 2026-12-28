import { AppError } from '../utils/AppError.js';

export function hasPermission(user, permissionCode) {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permissionCode);
}

/**
 * Requires ALL listed permissions.
 */
export function requirePermission(...requiredPermissions) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(AppError.unauthorized());
    }
    if (req.user.isSuperAdmin) {
      return next();
    }
    const missing = requiredPermissions.filter((perm) => !hasPermission(req.user, perm));
    if (missing.length > 0) {
      return next(
        AppError.forbidden(`Missing required permission(s): ${missing.join(', ')}`)
      );
    }
    return next();
  };
}

/**
 * Requires AT LEAST ONE of the listed permissions.
 */
export function requireAnyPermission(...permissions) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(AppError.unauthorized());
    }
    if (req.user.isSuperAdmin) {
      return next();
    }
    const allowed = permissions.some((perm) => hasPermission(req.user, perm));
    if (!allowed) {
      return next(
        AppError.forbidden(`Requires one of: ${permissions.join(', ')}`)
      );
    }
    return next();
  };
}

export function requireRole(...allowedSlugs) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(AppError.unauthorized());
    }
    if (req.user.isSuperAdmin) {
      return next();
    }
    const match = allowedSlugs.some((slug) => req.user.roleSlugs?.includes(slug));
    if (!match) {
      return next(AppError.forbidden(`Requires role: ${allowedSlugs.join(' or ')}`));
    }
    return next();
  };
}
