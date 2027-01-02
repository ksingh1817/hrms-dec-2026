import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/password.js';
import { addUtcDays, getLeaveYearForDate, toUtcDateOnly } from '../../utils/dates.js';
import { getActivePolicy, initializeEmployeeLeaveQuotas } from '../../utils/policyHelper.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { buildSoftDeleteWhere, restoreData, softDeleteData } from '../../utils/softDelete.js';
import { recordAuditLog } from '../../utils/audit.js';
import { nextEmployeeCode, sanitizeEmployee } from '../../utils/scoping.js';
import { authenticate, invalidateAuthCache } from '../../middleware/auth.js';
import { hasPermission, requirePermission } from '../../middleware/rbac.js';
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
  ifscCode: z.string().max(20).optional().nullable(),
  taxId: z.string().max(60).optional().nullable(),
  createLogin: z.boolean().optional().default(true),
  password: z.string().min(8).optional(),
  roleIds: z.array(z.string().uuid()).optional(),
  shiftId: z.string().uuid().optional().nullable(),
  baseSalary: z.number().min(0).optional(),
});

const rehireSchema = z.object({
  joinDate: z.string().min(8),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).optional().default('FULL_TIME'),
  status: z.enum(['PREBOARDING', 'ACTIVE']).optional().default('PREBOARDING'),
  departmentId: z.string().uuid().optional().nullable(),
  designationId: z.string().uuid().optional().nullable(),
  managerId: z.string().uuid().optional().nullable(),
  workLocation: z.string().max(100).optional().nullable(),
  createOnboardingPlan: z.boolean().optional().default(true),
  templateId: z.string().uuid().optional().nullable(),
  overrideEligibility: z.boolean().optional().default(false),
  notes: z.string().max(500).optional().nullable(),
});

// Departments
router.get(
  '/departments',
  requirePermission('departments:read'),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'departments:manage');
    const departments = await prisma.department.findMany({
      where: buildSoftDeleteWhere(req.query, canManage),
      orderBy: { name: 'asc' },
      include: {
        head: { select: { id: true, firstName: true, lastName: true, email: true } },
        _count: { select: { employees: { where: { deletedAt: null } } } },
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
    const activeEmployees = await prisma.employee.count({
      where: { departmentId: req.params.id, deletedAt: null },
    });
    if (activeEmployees > 0) {
      throw AppError.badRequest(`Cannot archive department with ${activeEmployees} active employee(s). Reassign them first.`);
    }
    const dept = await prisma.department.update({
      where: { id: req.params.id },
      data: { ...softDeleteData(req.user.id), isActive: false },
    });
    await recordAuditLog({
      req,
      action: 'DEPARTMENT_ARCHIVED',
      entityType: 'Department',
      entityId: dept.id,
      summary: `Archived department "${dept.name}" (${dept.code}).`,
    });
    res.json({ success: true, message: 'Department archived', data: dept });
  })
);

router.post(
  '/departments/:id/restore',
  requirePermission('departments:manage'),
  asyncHandler(async (req, res) => {
    const dept = await prisma.department.update({
      where: { id: req.params.id },
      data: { ...restoreData(), isActive: true },
    });
    await recordAuditLog({
      req,
      action: 'DEPARTMENT_RESTORED',
      entityType: 'Department',
      entityId: dept.id,
      summary: `Restored department "${dept.name}" (${dept.code}).`,
    });
    res.json({ success: true, message: 'Department restored', data: dept });
  })
);

// Designations
router.get(
  '/designations',
  requirePermission('departments:read'),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'departments:manage');
    const designations = await prisma.designation.findMany({
      where: buildSoftDeleteWhere(req.query, canManage),
      orderBy: [{ level: 'desc' }, { title: 'asc' }],
      include: { _count: { select: { employees: { where: { deletedAt: null } } } } },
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
    const activeEmployees = await prisma.employee.count({
      where: { designationId: req.params.id, deletedAt: null },
    });
    if (activeEmployees > 0) {
      throw AppError.badRequest(`Cannot archive designation assigned to ${activeEmployees} active employee(s).`);
    }
    const desig = await prisma.designation.update({
      where: { id: req.params.id },
      data: { ...softDeleteData(req.user.id), isActive: false },
    });
    await recordAuditLog({
      req,
      action: 'DESIGNATION_ARCHIVED',
      entityType: 'Designation',
      entityId: desig.id,
      summary: `Archived designation "${desig.title}".`,
    });
    res.json({ success: true, message: 'Designation archived', data: desig });
  })
);

router.post(
  '/designations/:id/restore',
  requirePermission('departments:manage'),
  asyncHandler(async (req, res) => {
    const desig = await prisma.designation.update({
      where: { id: req.params.id },
      data: { ...restoreData(), isActive: true },
    });
    await recordAuditLog({
      req,
      action: 'DESIGNATION_RESTORED',
      entityType: 'Designation',
      entityId: desig.id,
      summary: `Restored designation "${desig.title}".`,
    });
    res.json({ success: true, message: 'Designation restored', data: desig });
  })
);

// Employees
router.get(
  '/employees',
  requirePermission('employees:read'),
  asyncHandler(async (req, res) => {
    const canManage = hasPermission(req.user, 'employees:manage');
    const { page, limit, skip, take } = parsePagination(req.query, 20, 200);
    const search = String(req.query.search || '').trim();
    const departmentId = req.query.departmentId ? String(req.query.departmentId) : undefined;
    const status = req.query.status ? String(req.query.status) : undefined;

    const where = { ...buildSoftDeleteWhere(req.query, canManage) };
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
        employmentCycles: {
          orderBy: { cycleNumber: 'desc' },
          include: {
            onboardingPlans: { orderBy: { createdAt: 'desc' }, include: { tasks: { orderBy: { sortOrder: 'asc' } } } },
            offboardingCases: { orderBy: { createdAt: 'desc' }, include: { tasks: { orderBy: { sortOrder: 'asc' } } } },
          },
        },
        onboardingPlans: { orderBy: { createdAt: 'desc' }, include: { tasks: { orderBy: { sortOrder: 'asc' } } } },
        offboardingCases: { orderBy: { createdAt: 'desc' }, include: { tasks: { orderBy: { sortOrder: 'asc' } } } },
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
    const enriched = {
      ...emp,
      onboardingPlan: emp.onboardingPlans[0] || null,
      offboardingCase: emp.offboardingCases[0] || null,
    };
    res.json({ success: true, data: sanitizeEmployee(enriched, req.user) });
  })
);

router.get(
  '/employees/:id/cycles',
  requirePermission('employees:read'),
  asyncHandler(async (req, res) => {
    const cycles = await prisma.employmentCycle.findMany({
      where: { employeeId: req.params.id },
      orderBy: { cycleNumber: 'desc' },
      include: {
        onboardingPlans: {
          orderBy: { createdAt: 'desc' },
          include: { tasks: { select: { id: true, status: true, isMandatory: true } } },
        },
        offboardingCases: {
          orderBy: { createdAt: 'desc' },
          include: { tasks: { select: { id: true, status: true, isMandatory: true } } },
        },
      },
    });
    res.json({ success: true, data: cycles });
  })
);

router.post(
  '/employees/:id/rehire',
  requirePermission('employees:manage'),
  validate({ body: rehireSchema }),
  asyncHandler(async (req, res) => {
    const emp = await prisma.employee.findUnique({
      where: { id: req.params.id },
      include: {
        user: true,
        employmentCycles: { orderBy: { cycleNumber: 'desc' } },
      },
    });
    if (!emp) throw AppError.notFound('Employee not found');
    if (emp.deletedAt) throw AppError.badRequest('Restore the archived employee before rehiring.');
    if (!['EXITED', 'TERMINATED'].includes(emp.status)) {
      throw AppError.badRequest('Only exited or terminated employees can be rehired.');
    }

    const latestCycle = emp.employmentCycles[0];
    if (latestCycle && latestCycle.status === 'ACTIVE') {
      throw AppError.conflict('Employee already has an active employment cycle.');
    }
    if (latestCycle && !latestCycle.rehireEligible && !req.body.overrideEligibility) {
      throw AppError.badRequest('Employee is marked ineligible for rehire. Authorized override required.');
    }

    const joinDate = toUtcDateOnly(req.body.joinDate);
    if (!joinDate) throw AppError.badRequest('Invalid rehire join date');

    const policy = await getActivePolicy();
    const leaveYear = getLeaveYearForDate(joinDate, policy?.leaveYearStartMonth || 1);

    const result = await prisma.$transaction(async (tx) => {
      const nextCycleNumber = (latestCycle?.cycleNumber || 0) + 1;
      const newCycle = await tx.employmentCycle.create({
        data: {
          employeeId: emp.id,
          cycleNumber: nextCycleNumber,
          employmentType: req.body.employmentType,
          joinDate,
          status: 'ACTIVE',
          rehireEligible: true,
          notes: req.body.notes || `Rehired for employment cycle #${nextCycleNumber}`,
        },
      });

      const updatedEmp = await tx.employee.update({
        where: { id: emp.id },
        data: {
          status: req.body.status,
          employmentType: req.body.employmentType,
          joinDate,
          exitDate: null,
          confirmationDate: req.body.status === 'ACTIVE' ? joinDate : null,
          ...(req.body.departmentId !== undefined ? { departmentId: req.body.departmentId } : {}),
          ...(req.body.designationId !== undefined ? { designationId: req.body.designationId } : {}),
          ...(req.body.managerId !== undefined ? { managerId: req.body.managerId } : {}),
          ...(req.body.workLocation ? { workLocation: req.body.workLocation } : {}),
        },
      });

      if (emp.user) {
        await tx.user.update({ where: { id: emp.user.id }, data: { isActive: true } });
        invalidateAuthCache(emp.user.id);
      }

      await initializeEmployeeLeaveQuotas(emp.id, leaveYear, tx);

      let onboardingPlan = null;
      if (req.body.createOnboardingPlan) {
        const template = req.body.templateId
          ? await tx.checklistTemplate.findFirst({
              where: { id: req.body.templateId, deletedAt: null },
              include: { items: { orderBy: { sortOrder: 'asc' } } },
            })
          : await tx.checklistTemplate.findFirst({
              where: { type: 'ONBOARDING', isDefault: true, isActive: true, deletedAt: null },
              include: { items: { orderBy: { sortOrder: 'asc' } } },
            });

        onboardingPlan = await tx.onboardingPlan.create({
          data: {
            employeeId: emp.id,
            employmentCycleId: newCycle.id,
            templateId: template?.id || null,
            startDate: joinDate,
            targetCompletionDate: addUtcDays(joinDate, 14),
            status: 'IN_PROGRESS',
            notes: `Rehire onboarding — Cycle #${nextCycleNumber}`,
            tasks: template
              ? {
                  create: template.items.map((item) => ({
                    title: item.title,
                    description: item.description,
                    category: item.category,
                    dueDate: addUtcDays(joinDate, item.dueOffsetDays),
                    isMandatory: item.isMandatory,
                    sortOrder: item.sortOrder,
                  })),
                }
              : undefined,
          },
          include: { tasks: true },
        });
      }

      return { employee: updatedEmp, cycle: newCycle, onboardingPlan };
    });

    await recordAuditLog({
      req,
      action: 'EMPLOYEE_REHIRED',
      entityType: 'Employee',
      entityId: emp.id,
      summary: `Rehired ${emp.firstName} ${emp.lastName} into employment cycle #${result.cycle.cycleNumber}.`,
      metadata: { cycleId: result.cycle.id, overrideEligibility: req.body.overrideEligibility },
    });

    res.status(201).json({ success: true, data: result });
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
          ifscCode: payload.ifscCode ? payload.ifscCode.toUpperCase() : null,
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

      // Create initial employment cycle (#1)
      await tx.employmentCycle.create({
        data: {
          employeeId: created.id,
          cycleNumber: 1,
          employmentType: payload.employmentType,
          joinDate,
          status: ['EXITED', 'TERMINATED'].includes(payload.status) ? payload.status : 'ACTIVE',
          rehireEligible: true,
        },
      });

      // Initialize leave quotas for leave year
      const policy = await getActivePolicy();
      await initializeEmployeeLeaveQuotas(
        created.id,
        getLeaveYearForDate(joinDate, policy?.leaveYearStartMonth || 1),
        tx
      );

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

router.delete(
  '/employees/:id',
  requirePermission('employees:manage'),
  asyncHandler(async (req, res) => {
    if (req.user.employeeId === req.params.id) {
      throw AppError.badRequest('You cannot archive your own employee record.');
    }
    const existing = await prisma.employee.findUnique({
      where: { id: req.params.id },
      include: { user: true },
    });
    if (!existing) throw AppError.notFound('Employee not found');

    const [unreturnedAssets, activePlans, activeCases] = await Promise.all([
      prisma.assetAllocation.count({
        where: { employeeId: existing.id, status: { in: ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'] } },
      }),
      prisma.onboardingPlan.count({
        where: { employeeId: existing.id, status: { in: ['NOT_STARTED', 'IN_PROGRESS'] } },
      }),
      prisma.offboardingCase.count({
        where: { employeeId: existing.id, status: { in: ['INITIATED', 'IN_PROGRESS', 'CLEARANCE_PENDING'] } },
      }),
    ]);
    if (unreturnedAssets > 0) {
      throw AppError.badRequest(`Cannot archive employee with ${unreturnedAssets} unreturned asset(s).`);
    }
    if (activePlans > 0 || activeCases > 0) {
      throw AppError.badRequest('Cannot archive employee with active onboarding/offboarding workflows.');
    }

    const archived = await prisma.$transaction(async (tx) => {
      const emp = await tx.employee.update({
        where: { id: existing.id },
        data: softDeleteData(req.user.id),
      });
      if (existing.user) {
        await tx.user.update({ where: { id: existing.user.id }, data: { isActive: false } });
        await tx.refreshToken.updateMany({
          where: { userId: existing.user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        invalidateAuthCache(existing.user.id);
      }
      return emp;
    });

    await recordAuditLog({
      req,
      action: 'EMPLOYEE_ARCHIVED',
      entityType: 'Employee',
      entityId: existing.id,
      summary: `Archived employee ${existing.firstName} ${existing.lastName} (${existing.employeeCode}). Historical payroll & lifecycle records preserved.`,
    });

    res.json({ success: true, message: 'Employee archived', data: archived });
  })
);

router.post(
  '/employees/:id/restore',
  requirePermission('employees:manage'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.employee.findUnique({ where: { id: req.params.id } });
    if (!existing) throw AppError.notFound('Employee not found');
    const restored = await prisma.employee.update({
      where: { id: existing.id },
      data: restoreData(),
    });
    await recordAuditLog({
      req,
      action: 'EMPLOYEE_RESTORED',
      entityType: 'Employee',
      entityId: existing.id,
      summary: `Restored archived employee ${existing.firstName} ${existing.lastName} (${existing.employeeCode}).`,
    });
    res.json({ success: true, message: 'Employee restored', data: restored });
  })
);

export default router;
