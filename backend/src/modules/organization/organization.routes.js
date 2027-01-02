import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/password.js';
import { toUtcDateOnly } from '../../utils/dates.js';
import { initializeEmployeeLeaveQuotas } from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { recordAuditLog } from '../../utils/audit.js';
import { nextEmployeeCode, sanitizeEmployee } from '../../utils/scoping.js';
import { authenticate, invalidateAuthCache } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

const departmentSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(20),
  description: z.string().max(300).optional().nullable(),
  headId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().optional(),
});

const designationSchema = z.object({
  title: z.string().min(2).max(100),
  code: z.string().min(2).max(20),
  level: z.number().int().min(1).max(10).optional(),
  description: z.string().max(300).optional().nullable(),
  isActive: z.boolean().optional(),
});

const createEmployeeSchema = z.object({
  employeeCode: z.string().min(2).max(30).optional(),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  email: z.string().email(),
  phone: z.string().max(40).optional().nullable(),
  dateOfBirth: z.string().optional().nullable(),
  gender: z.enum(['MALE', 'FEMALE', 'NON_BINARY', 'PREFER_NOT_TO_SAY']).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  emergencyContactName: z.string().max(100).optional().nullable(),
  emergencyContactPhone: z.string().max(40).optional().nullable(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).optional().default('FULL_TIME'),
  status: z.enum(['PREBOARDING', 'ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD', 'EXITED', 'TERMINATED']).optional().default('PREBOARDING'),
  joinDate: z.string().min(8),
  workLocation: z.string().max(100).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  designationId: z.string().uuid().optional().nullable(),
  managerId: z.string().uuid().optional().nullable(),
  bankName: z.string().max(100).optional().nullable(),
  bankAccountNumber: z.string().max(60).optional().nullable(),
  taxId: z.string().max(60).optional().nullable(),
  createLogin: z.boolean().optional().default(true),
  password: z.string().min(8).optional(),
  roleIds: z.array(z.string().uuid()).optional(),
  shiftId: z.string().uuid().optional().nullable(),
  baseSalary: z.number().min(0).optional(),
});

// Departments
router.get(
  '/departments',
  requirePermission('departments:read'),
  asyncHandler(async (_req, res) => {
    const departments = await prisma.department.findMany({
      orderBy: { name: 'asc' },
      include: {
        head: { select: { id: true, firstName: true, lastName: true, email: true } },
        _count: { select: { employees: true } },
      },
    });
    res.json({ success: true, data: departments });
  })
);

router.post(
  '/departments',
  requirePermission('departments:manage'),
  validate({ body: departmentSchema }),
  asyncHandler(async (req, res) => {
    const dept = await prisma.department.create({
      data: {
        ...req.body,
        code: req.body.code.toUpperCase(),
      },
    });
    await recordAuditLog({
      req,
      action: 'DEPARTMENT_CREATED',
      entityType: 'Department',
      entityId: dept.id,
      summary: `Created department "${dept.name}" (${dept.code}).`,
    });
    res.status(201).json({ success: true, data: dept });
  })
);

router.patch(
  '/departments/:id',
  requirePermission('departments:manage'),
  validate({ body: departmentSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.code) data.code = data.code.toUpperCase();
    const dept = await prisma.department.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: dept });
  })
);

router.delete(
  '/departments/:id',
  requirePermission('departments:manage'),
  asyncHandler(async (req, res) => {
    await prisma.department.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: 'Department deleted' });
  })
);

// Designations
router.get(
  '/designations',
  requirePermission('departments:read'),
  asyncHandler(async (_req, res) => {
    const designations = await prisma.designation.findMany({
      orderBy: [{ level: 'desc' }, { title: 'asc' }],
      include: { _count: { select: { employees: true } } },
    });
    res.json({ success: true, data: designations });
  })
);

router.post(
  '/designations',
  requirePermission('departments:manage'),
  validate({ body: designationSchema }),
  asyncHandler(async (req, res) => {
    const desig = await prisma.designation.create({
      data: { ...req.body, code: req.body.code.toUpperCase() },
    });
    res.status(201).json({ success: true, data: desig });
  })
);

router.patch(
  '/designations/:id',
  requirePermission('departments:manage'),
  validate({ body: designationSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    if (data.code) data.code = data.code.toUpperCase();
    const desig = await prisma.designation.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: desig });
  })
);

router.delete(
  '/designations/:id',
  requirePermission('departments:manage'),
  asyncHandler(async (req, res) => {
    await prisma.designation.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: 'Designation deleted' });
  })
);

// Employees
router.get(
  '/employees',
  requirePermission('employees:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip, take } = parsePagination(req.query, 50, 200);
    const search = String(req.query.search || '').trim();
    const departmentId = req.query.departmentId ? String(req.query.departmentId) : undefined;
    const status = req.query.status ? String(req.query.status) : undefined;

    const where = {};
    if (departmentId) where.departmentId = departmentId;
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { employeeCode: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.employee.findMany({
        where,
        skip,
        take,
        orderBy: [{ employeeCode: 'asc' }],
        include: {
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, title: true, code: true, level: true } },
          manager: { select: { id: true, firstName: true, lastName: true, email: true } },
          user: {
            select: {
              id: true,
              isActive: true,
              roles: { select: { role: { select: { id: true, name: true, slug: true } } } },
            },
          },
          shiftAssignments: {
            where: { OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }] },
            orderBy: { effectiveFrom: 'desc' },
            take: 1,
            include: { shift: { select: { id: true, name: true, code: true, startTime: true, endTime: true, isOvernight: true, color: true } } },
          },
        },
      }),
      prisma.employee.count({ where }),
    ]);

    res.json({
      success: true,
      data: items.map((emp) =>
        sanitizeEmployee(
          {
            ...emp,
            currentShift: emp.shiftAssignments[0]?.shift || null,
            customWeekendDays: emp.shiftAssignments[0]?.customWeekendDays || [],
            roles: emp.user?.roles.map((r) => r.role) || [],
          },
          req.user
        )
      ),
      meta: buildPaginationMeta(total, page, limit),
    });
  })
);

router.get(
  '/employees/:id',
  requirePermission('employees:read'),
  asyncHandler(async (req, res) => {
    const emp = await prisma.employee.findUnique({
      where: { id: req.params.id },
      include: {
        department: true,
        designation: true,
        manager: { select: { id: true, firstName: true, lastName: true, email: true } },
        reports: { select: { id: true, firstName: true, lastName: true, employeeCode: true, status: true } },
        user: {
          select: {
            id: true,
            email: true,
            isActive: true,
            lastLoginAt: true,
            roles: { select: { role: { select: { id: true, name: true, slug: true } } } },
          },
        },
        shiftAssignments: {
          orderBy: { effectiveFrom: 'desc' },
          include: { shift: true },
        },
        leaveQuotas: {
          where: { year: new Date().getUTCFullYear() },
          include: { leaveType: true },
        },
        onboardingPlan: { include: { tasks: { orderBy: { sortOrder: 'asc' } } } },
        offboardingCase: { include: { tasks: { orderBy: { sortOrder: 'asc' } } } },
        salaries: {
          where: { isActive: true },
          include: { components: { include: { component: true } } },
          take: 1,
        },
        assetAllocations: {
          orderBy: { allocatedAt: 'desc' },
          include: {
            asset: {
              include: { category: { select: { name: true, code: true } } },
            },
          },
        },
      },
    });
    if (!emp) throw AppError.notFound('Employee not found');
    res.json({ success: true, data: sanitizeEmployee(emp, req.user) });
  })
);

router.post(
  '/employees',
  requirePermission('employees:manage'),
  validate({ body: createEmployeeSchema }),
  asyncHandler(async (req, res) => {
    const payload = req.body;
    const email = payload.email.trim().toLowerCase();
    const joinDate = toUtcDateOnly(payload.joinDate);
    if (!joinDate) throw AppError.badRequest('Invalid join date');

    const employee = await prisma.$transaction(async (tx) => {
      const employeeCode = payload.employeeCode || (await nextEmployeeCode(tx));
      const created = await tx.employee.create({
        data: {
          employeeCode,
          firstName: payload.firstName,
          lastName: payload.lastName,
          email,
          phone: payload.phone,
          dateOfBirth: payload.dateOfBirth ? toUtcDateOnly(payload.dateOfBirth) : null,
          gender: payload.gender || null,
          address: payload.address,
          emergencyContactName: payload.emergencyContactName,
          emergencyContactPhone: payload.emergencyContactPhone,
          employmentType: payload.employmentType,
          status: payload.status,
          joinDate,
          workLocation: payload.workLocation || 'Headquarters',
          departmentId: payload.departmentId || null,
          designationId: payload.designationId || null,
          managerId: payload.managerId || null,
          bankName: payload.bankName,
          bankAccountNumber: payload.bankAccountNumber,
          taxId: payload.taxId,
        },
      });

      if (payload.createLogin) {
        const passwordHash = await hashPassword(payload.password || 'Password@123');
        const user = await tx.user.create({
          data: {
            email,
            passwordHash,
            employeeId: created.id,
            isActive: true,
          },
        });
        let roleIds = payload.roleIds || [];
        if (roleIds.length === 0) {
          const defaultRole = await tx.role.findUnique({ where: { slug: 'employee' } });
          if (defaultRole) roleIds = [defaultRole.id];
        }
        if (roleIds.length > 0) {
          await tx.userRole.createMany({
            data: roleIds.map((roleId) => ({ userId: user.id, roleId })),
            skipDuplicates: true,
          });
        }
      }

      // Assign shift
      const shiftId =
        payload.shiftId ||
        (await tx.shift.findFirst({ where: { isDefault: true, isActive: true } }))?.id;
      if (shiftId) {
        await tx.shiftAssignment.create({
          data: { employeeId: created.id, shiftId, effectiveFrom: joinDate },
        });
      }

      // Initialize leave quotas for join year
      await initializeEmployeeLeaveQuotas(created.id, joinDate.getUTCFullYear(), tx);

      // Optional initial compensation
      if (payload.baseSalary && payload.baseSalary > 0) {
        const components = await tx.salaryComponent.findMany({ where: { isActive: true } });
        await tx.employeeSalary.create({
          data: {
            employeeId: created.id,
            effectiveFrom: joinDate,
            baseSalary: payload.baseSalary,
            isActive: true,
            components: {
              create: components.map((c) => ({ componentId: c.id, value: c.defaultValue })),
            },
          },
        });
      }

      return created;
    });

    await recordAuditLog({
      req,
      action: 'EMPLOYEE_CREATED',
      entityType: 'Employee',
      entityId: employee.id,
      summary: `Created employee ${employee.firstName} ${employee.lastName} (${employee.employeeCode}).`,
    });

    res.status(201).json({ success: true, data: employee });
  })
);

router.patch(
  '/employees/:id',
  requirePermission('employees:manage'),
  validate({ body: createEmployeeSchema.partial() }),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    delete data.createLogin;
    delete data.password;
    delete data.roleIds;
    delete data.shiftId;
    delete data.baseSalary;

    if (data.status && ['EXITED', 'TERMINATED'].includes(data.status)) {
      throw AppError.badRequest('Use the Offboarding workflow to exit or terminate an employee so access and assets are cleared properly.');
    }

    if (data.joinDate) data.joinDate = toUtcDateOnly(data.joinDate);
    if (data.dateOfBirth) data.dateOfBirth = toUtcDateOnly(data.dateOfBirth);
    if (data.email) data.email = data.email.trim().toLowerCase();

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.employee.findUnique({
        where: { id: req.params.id },
        include: { user: true },
      });
      if (!existing) throw AppError.notFound('Employee not found');

      const emp = await tx.employee.update({
        where: { id: req.params.id },
        data,
        include: { department: true, designation: true },
      });

      // Keep login User.email synchronized when Employee.email changes
      if (data.email && existing.user && data.email !== existing.user.email) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: { email: data.email },
        });
        invalidateAuthCache(existing.user.id);
      }

      return emp;
    });

    await recordAuditLog({
      req,
      action: 'EMPLOYEE_UPDATED',
      entityType: 'Employee',
      entityId: updated.id,
      summary: `Updated employee profile for ${updated.firstName} ${updated.lastName}.`,
    });

    res.json({ success: true, data: updated });
  })
);

export default router;
