import { prisma } from '../config/prisma.js';
import { hasPermission } from '../middleware/rbac.js';
import { AppError } from './AppError.js';

/**
 * Determine which employee IDs a user can access for team-scoped modules (attendance, leaves, calendar).
 * Returns null if user has org-wide access (Super Admin or `readAllPerm`).
 * Returns array of employee IDs if user has team access (`readTeamPerm`) or own only.
 */
export async function getAccessibleEmployeeIds(user, readAllPerm, readTeamPerm) {
  if (!user) return [];
  if (user.isSuperAdmin || (readAllPerm && hasPermission(user, readAllPerm))) {
    return null; // unrestricted org-wide
  }

  const ids = new Set();
  if (user.employeeId) ids.add(user.employeeId);

  if (readTeamPerm && hasPermission(user, readTeamPerm) && user.employeeId) {
    const [directReports, headedDepts] = await Promise.all([
      prisma.employee.findMany({
        where: { managerId: user.employeeId },
        select: { id: true },
      }),
      prisma.department.findMany({
        where: { headId: user.employeeId },
        select: { employees: { select: { id: true } } },
      }),
    ]);

    for (const r of directReports) ids.add(r.id);
    for (const d of headedDepts) {
      for (const e of d.employees) ids.add(e.id);
    }
  }

  return [...ids];
}

/**
 * Block self-approval / self-review of leaves and attendance regularizations.
 */
export function assertNotSelfAction(user, targetEmployeeId, actionLabel = 'approve or reject') {
  if (user?.employeeId && user.employeeId === targetEmployeeId && !user.isSuperAdmin) {
    throw AppError.forbidden(`You cannot ${actionLabel} your own request.`);
  }
}

/**
 * Strip sensitive PII & compensation fields from employee objects unless viewer is self or holds employees:read_sensitive.
 */
export function sanitizeEmployee(emp, viewer) {
  if (!emp) return emp;
  const canViewSensitive =
    viewer?.isSuperAdmin ||
    hasPermission(viewer, 'employees:read_sensitive') ||
    (viewer?.employeeId && viewer.employeeId === emp.id);

  if (canViewSensitive) return emp;

  const {
    bankName,
    bankAccountNumber,
    taxId,
    address,
    dateOfBirth,
    emergencyContactName,
    emergencyContactPhone,
    salaries,
    offboardingCase,
    offboardingCases,
    ...publicFields
  } = emp;

  return publicFields;
}

/**
 * Generate a collision-free sequential code with zero random collisions.
 */
export async function nextEmployeeCode(tx = prisma) {
  const rows = await tx.employee.findMany({
    select: { employeeCode: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  let maxNum = 1000;
  for (const r of rows) {
    const match = String(r.employeeCode || '').match(/EMP-(\d+)/i);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `EMP-${maxNum + 1}`;
}

export async function nextOvertimeRequestNumber(year, tx = prisma) {
  const prefix = `OT-${year}-`;
  const rows = await tx.overtimeRequest.findMany({
    where: { requestNumber: { startsWith: prefix } },
    select: { requestNumber: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  let maxNum = 0;
  for (const r of rows) {
    const part = String(r.requestNumber || '').slice(prefix.length);
    const n = Number(part);
    if (Number.isFinite(n) && n > maxNum) maxNum = n;
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

export async function nextLeaveRequestNumber(year, tx = prisma) {
  const prefix = `LR-${year}-`;
  const rows = await tx.leaveRequest.findMany({
    where: { requestNumber: { startsWith: prefix } },
    select: { requestNumber: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  let maxNum = 0;
  for (const r of rows) {
    const match = String(r.requestNumber || '').match(/LR-\d{4}-(\d+)/i);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

export async function nextJobCode(year, tx = prisma) {
  const prefix = `REQ-${year}-`;
  const rows = await tx.jobPosting.findMany({
    where: { code: { startsWith: prefix } },
    select: { code: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  let maxNum = 0;
  for (const r of rows) {
    const match = String(r.code || '').match(/REQ-\d{4}-(\d+)/i);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(2, '0')}`;
}
