import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { recordAuditLog } from '../../utils/audit.js';
import { authenticate, invalidateAuthCache } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const roleSchema = z.object({
  name: z.string().min(2).max(80),
  slug: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens')
    .optional(),
  description: z.string().max(300).optional().nullable(),
  permissionIds: z.array(z.string().uuid()).optional(),
});

const assignPermissionsSchema = z.object({
  permissionIds: z.array(z.string().uuid()),
});

const assignUserRolesSchema = z.object({
  roleIds: z.array(z.string().uuid()).min(1, 'At least one role is required'),
});

const userStatusSchema = z.object({
  isActive: z.boolean(),
});

function toSlug(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

router.get(
  '/permissions',
  requirePermission('roles:read'),
  asyncHandler(async (_req, res) => {
    const permissions = await prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { code: 'asc' }],
    });
    const grouped = permissions.reduce((acc, p) => {
      acc[p.module] = acc[p.module] || [];
      acc[p.module].push(p);
      return acc;
    }, {});
    res.json({ success: true, data: { list: permissions, grouped } });
  })
);

router.get(
  '/roles',
  requirePermission('roles:read'),
  asyncHandler(async (_req, res) => {
    const roles = await prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
    });
    const data = roles.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.users,
      permissions: r.permissions.map((rp) => rp.permission),
      permissionIds: r.permissions.map((rp) => rp.permissionId),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
    res.json({ success: true, data });
  })
);

router.post(
  '/roles',
  requirePermission('roles:manage'),
  validate({ body: roleSchema }),
  asyncHandler(async (req, res) => {
    const { name, description, permissionIds = [] } = req.body;
    const slug = req.body.slug || toSlug(name);

    const role = await prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: { name, slug, description, isSystem: false },
      });
      if (permissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({ roleId: created.id, permissionId })),
          skipDuplicates: true,
        });
      }
      return created;
    });

    await recordAuditLog({
      req,
      action: 'RBAC_ROLE_CREATED',
      entityType: 'Role',
      entityId: role.id,
      summary: `Created role "${role.name}" with ${permissionIds.length} permission(s).`,
    });

    res.status(201).json({ success: true, data: role });
  })
);

router.patch(
  '/roles/:id',
  requirePermission('roles:manage'),
  validate({ body: roleSchema.partial() }),
  asyncHandler(async (req, res) => {
    const existing = await prisma.role.findUnique({ where: { id: req.params.id } });
    if (!existing) throw AppError.notFound('Role not found');
    if (existing.slug === 'super-admin' && !req.user.isSuperAdmin) {
      throw AppError.forbidden('Only a Super Admin can modify the Super Admin role');
    }
    if (existing.isSystem && req.body.name && req.body.name !== existing.name) {
      throw AppError.badRequest('System role names cannot be changed');
    }

    const role = await prisma.role.update({
      where: { id: req.params.id },
      data: {
        ...(!existing.isSystem && req.body.name ? { name: req.body.name } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
      },
    });
    invalidateAuthCache();

    await recordAuditLog({
      req,
      action: 'RBAC_ROLE_UPDATED',
      entityType: 'Role',
      entityId: role.id,
      summary: `Updated role "${role.name}".`,
    });

    res.json({ success: true, data: role });
  })
);

router.put(
  '/roles/:id/permissions',
  requirePermission('roles:manage'),
  validate({ body: assignPermissionsSchema }),
  asyncHandler(async (req, res) => {
    const role = await prisma.role.findUnique({ where: { id: req.params.id } });
    if (!role) throw AppError.notFound('Role not found');
    if (role.slug === 'super-admin') {
      throw AppError.forbidden('Super Admin permissions are immutable and always include all permissions');
    }

    const { permissionIds } = req.body;

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      ...(permissionIds.length > 0
        ? [
            prisma.rolePermission.createMany({
              data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
              skipDuplicates: true,
            }),
          ]
        : []),
    ]);
    invalidateAuthCache();

    await recordAuditLog({
      req,
      action: 'RBAC_PERMISSIONS_SYNCED',
      entityType: 'Role',
      entityId: role.id,
      summary: `Synced ${permissionIds.length} permission(s) for role "${role.name}".`,
    });

    res.json({ success: true, message: 'Role permissions updated' });
  })
);

router.delete(
  '/roles/:id',
  requirePermission('roles:manage'),
  asyncHandler(async (req, res) => {
    const role = await prisma.role.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { users: true } } },
    });
    if (!role) throw AppError.notFound('Role not found');
    if (role.isSystem) throw AppError.badRequest('System roles cannot be deleted');
    if (role._count.users > 0) {
      throw AppError.badRequest('Reassign users before deleting this role');
    }

    await prisma.role.delete({ where: { id: role.id } });
    await recordAuditLog({
      req,
      action: 'RBAC_ROLE_DELETED',
      entityType: 'Role',
      entityId: role.id,
      summary: `Deleted role "${role.name}".`,
    });
    res.json({ success: true, message: 'Role deleted' });
  })
);

router.get(
  '/users',
  requirePermission('roles:read'),
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      orderBy: { email: 'asc' },
      select: {
        id: true,
        email: true,
        isActive: true,
        lastLoginAt: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            status: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
        roles: {
          select: {
            role: { select: { id: true, name: true, slug: true } },
          },
        },
      },
    });
    res.json({
      success: true,
      data: users.map((u) => ({
        ...u,
        roles: u.roles.map((r) => r.role),
      })),
    });
  })
);

router.put(
  '/users/:id/roles',
  requirePermission('roles:manage'),
  validate({ body: assignUserRolesSchema }),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      include: { roles: { include: { role: true } } },
    });
    if (!user) throw AppError.notFound('User not found');

    const { roleIds } = req.body;
    const requestedRoles = await prisma.role.findMany({ where: { id: { in: roleIds } } });
    const assigningSuperAdmin = requestedRoles.some((r) => r.slug === 'super-admin');
    const targetIsSuperAdmin = user.roles.some((ur) => ur.role.slug === 'super-admin');

    if ((assigningSuperAdmin || targetIsSuperAdmin) && !req.user.isSuperAdmin) {
      throw AppError.forbidden('Only a Super Admin can grant or revoke the Super Admin role');
    }

    await prisma.$transaction([
      prisma.userRole.deleteMany({ where: { userId: user.id } }),
      prisma.userRole.createMany({
        data: roleIds.map((roleId) => ({ userId: user.id, roleId })),
        skipDuplicates: true,
      }),
    ]);
    invalidateAuthCache(user.id);

    await recordAuditLog({
      req,
      action: 'RBAC_USER_ROLES_UPDATED',
      entityType: 'User',
      entityId: user.id,
      summary: `Updated role assignments for ${user.email}.`,
      metadata: { roleIds },
    });

    res.json({ success: true, message: 'User roles updated' });
  })
);

router.patch(
  '/users/:id/status',
  requirePermission('roles:manage'),
  validate({ body: userStatusSchema }),
  asyncHandler(async (req, res) => {
    if (req.params.id === req.user.id && !req.body.isActive) {
      throw AppError.badRequest('You cannot deactivate your own account');
    }
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { isActive: req.body.isActive },
      select: { id: true, email: true, isActive: true },
    });
    if (!user.isActive) {
      await prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    invalidateAuthCache(user.id);
    await recordAuditLog({
      req,
      action: user.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entityType: 'User',
      entityId: user.id,
      summary: `${user.isActive ? 'Activated' : 'Deactivated'} account ${user.email}.`,
    });
    res.json({ success: true, data: user });
  })
);

export default router;
