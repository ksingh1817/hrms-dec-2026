import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { PERMISSIONS, DEFAULT_ROLES } from '../src/constants/permissions.js';

const prisma = new PrismaClient();
const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Password@123';

function utcDate(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day));
}

function addDays(date, days) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

async function main() {
  console.log('Seeding HRMS PostgreSQL database...');

  // 1. Permissions
  for (const perm of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      update: {
        module: perm.module,
        name: perm.name,
        description: perm.description,
      },
      create: perm,
    });
  }
  const allPerms = await prisma.permission.findMany();
  const permByCode = new Map(allPerms.map((p) => [p.code, p]));

  // 2. Roles & RolePermissions
  const roleBySlug = new Map();
  for (const roleDef of DEFAULT_ROLES) {
    const role = await prisma.role.upsert({
      where: { slug: roleDef.slug },
      update: {
        name: roleDef.name,
        description: roleDef.description,
        isSystem: roleDef.isSystem,
      },
      create: {
        name: roleDef.name,
        slug: roleDef.slug,
        description: roleDef.description,
        isSystem: roleDef.isSystem,
      },
    });
    roleBySlug.set(role.slug, role);

    for (const code of roleDef.permissions) {
      const perm = permByCode.get(code);
      if (!perm) continue;
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: perm.id,
          },
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId: perm.id,
        },
      });
    }
  }

  // 3. Company Policy & Public Holidays
  const policy = await prisma.companyPolicy.upsert({
    where: { name: 'Global Standard Policy 2026' },
    update: { isDefault: true },
    create: {
      name: 'Global Standard Policy 2026',
      companyName: 'Meridian Workforce Inc.',
      isDefault: true,
      timezone: 'UTC',
      currency: 'USD',
      weekendDays: [0, 6], // Sunday & Saturday (editable dynamically)
      workHoursPerDay: 8,
      halfDayHours: 4,
      defaultGraceMinutes: 15,
      lateMarkThresholdMinutes: 15,
      earlyExitThresholdMinutes: 15,
      overtimeEnabled: true,
      overtimeMinMinutes: 30,
      overtimeRateMultiplier: 1.5,
      leaveYearStartMonth: 1,
      allowOverdrawnLeaves: true,
      maxOverdrawnDays: 5,
      autoCarryForward: true,
      attendanceRegularizationDays: 7,
      payrollCutoffDay: 25,
      payrollPayDay: 1,
      effectiveFrom: utcDate(2026, 1, 1),
      description: 'Default company-wide policy governing weekends, attendance grace periods, overtime, overdrawn leaves, and payroll cycles.',
    },
  });

  const holidays = [
    { name: "New Year's Day", date: utcDate(2026, 1, 1), isRecurring: true, description: 'Annual New Year holiday' },
    { name: 'Founders Day', date: utcDate(2026, 2, 16), isRecurring: true, description: 'Company anniversary celebration' },
    { name: 'Spring Equinox Break', date: utcDate(2026, 3, 20), isOptional: true, description: 'Optional floating holiday' },
    { name: 'Memorial Day', date: utcDate(2026, 5, 25), isRecurring: false, description: 'Public holiday' },
    { name: 'Independence Day', date: utcDate(2026, 7, 4), isRecurring: true, description: 'National holiday' },
    { name: 'Labor Day', date: utcDate(2026, 9, 7), isRecurring: false, description: 'National holiday' },
    { name: 'Thanksgiving Day', date: utcDate(2026, 11, 26), isRecurring: false, description: 'Public holiday' },
    { name: 'Christmas Day', date: utcDate(2026, 12, 25), isRecurring: true, description: 'Year-end holiday' },
    { name: "New Year's Day 2027", date: utcDate(2027, 1, 1), isRecurring: true, description: 'Annual New Year holiday' },
  ];

  for (const h of holidays) {
    await prisma.publicHoliday.upsert({
      where: {
        policyId_date_name: {
          policyId: policy.id,
          date: h.date,
          name: h.name,
        },
      },
      update: {
        isOptional: Boolean(h.isOptional),
        isRecurring: Boolean(h.isRecurring),
        description: h.description,
      },
      create: {
        policyId: policy.id,
        name: h.name,
        date: h.date,
        isOptional: Boolean(h.isOptional),
        isRecurring: Boolean(h.isRecurring),
        description: h.description,
      },
    });
  }

  // 4. Departments & Designations
  const deptDefs = [
    { name: 'Engineering', code: 'ENG', description: 'Platform, web, mobile, and infrastructure teams.' },
    { name: 'Product & Design', code: 'PRD', description: 'Product management, UX research, and visual design.' },
    { name: 'People & HR', code: 'HR', description: 'Talent acquisition, people operations, and compliance.' },
    { name: 'Finance & Payroll', code: 'FIN', description: 'Accounting, payroll operations, and financial planning.' },
    { name: 'Sales & Operations', code: 'OPS', description: 'Customer success, revenue ops, and business operations.' },
  ];
  const deptByCode = new Map();
  for (const d of deptDefs) {
    const dept = await prisma.department.upsert({
      where: { code: d.code },
      update: { name: d.name, description: d.description },
      create: d,
    });
    deptByCode.set(d.code, dept);
  }

  const desigDefs = [
    { title: 'Chief Technology Officer', code: 'CTO', level: 5 },
    { title: 'Head of People', code: 'HOP', level: 5 },
    { title: 'Engineering Manager', code: 'ENG-MGR', level: 4 },
    { title: 'Senior Software Engineer', code: 'SR-SWE', level: 3 },
    { title: 'Software Engineer', code: 'SWE', level: 2 },
    { title: 'DevOps Engineer', code: 'DEVOPS', level: 3 },
    { title: 'Product Designer', code: 'PDES', level: 3 },
    { title: 'Senior Payroll Specialist', code: 'SR-PAY', level: 3 },
    { title: 'Talent Acquisition Lead', code: 'TA-LEAD', level: 3 },
    { title: 'Operations Analyst', code: 'OPS-AN', level: 2 },
  ];
  const desigByCode = new Map();
  for (const d of desigDefs) {
    const desig = await prisma.designation.upsert({
      where: { code: d.code },
      update: { title: d.title, level: d.level },
      create: d,
    });
    desigByCode.set(d.code, desig);
  }

  // 5. Shifts
  const generalShift = await prisma.shift.upsert({
    where: { code: 'GEN' },
    update: {},
    create: {
      name: 'General Shift',
      code: 'GEN',
      startTime: '09:00',
      endTime: '18:00',
      isOvernight: false,
      breakMinutes: 60,
      gracePeriodMinutes: 15,
      lateAfterMinutes: 15,
      earlyExitGraceMinutes: 15,
      halfDayHours: 4,
      fullDayHours: 8,
      color: '#0f766e',
      isDefault: true,
      description: 'Standard daytime schedule with 1-hour lunch break.',
    },
  });

  const earlyShift = await prisma.shift.upsert({
    where: { code: 'EARLY' },
    update: {},
    create: {
      name: 'Morning Early Shift',
      code: 'EARLY',
      startTime: '06:00',
      endTime: '15:00',
      isOvernight: false,
      breakMinutes: 60,
      gracePeriodMinutes: 10,
      lateAfterMinutes: 15,
      earlyExitGraceMinutes: 10,
      halfDayHours: 4,
      fullDayHours: 8,
      color: '#2563eb',
      isDefault: false,
      description: 'Early regional coverage shift.',
    },
  });

  const nightShift = await prisma.shift.upsert({
    where: { code: 'NIGHT' },
    update: {},
    create: {
      name: 'Night Operations Shift',
      code: 'NIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 45,
      gracePeriodMinutes: 15,
      lateAfterMinutes: 15,
      earlyExitGraceMinutes: 15,
      halfDayHours: 4,
      fullDayHours: 7.25,
      color: '#7c3aed',
      isDefault: false,
      description: 'Overnight SRE and global support coverage.',
    },
  });

  // 6. Employees & Users
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  const empDefs = [
    {
      code: 'EMP-1001',
      firstName: 'Priya',
      lastName: 'Sharma',
      email: 'admin@acme.com',
      phone: '+1-555-0101',
      dept: 'ENG',
      desig: 'CTO',
      status: 'ACTIVE',
      joinDate: utcDate(2022, 1, 10),
      role: 'super-admin',
      shift: generalShift,
      baseSalary: 9500,
    },
    {
      code: 'EMP-1002',
      firstName: 'Maya',
      lastName: 'Patel',
      email: 'hr@acme.com',
      phone: '+1-555-0102',
      dept: 'HR',
      desig: 'HOP',
      status: 'ACTIVE',
      joinDate: utcDate(2022, 6, 15),
      role: 'hr-manager',
      shift: generalShift,
      baseSalary: 7200,
      managerEmail: 'admin@acme.com',
    },
    {
      code: 'EMP-1003',
      firstName: 'Marcus',
      lastName: 'Vance',
      email: 'manager@acme.com',
      phone: '+1-555-0103',
      dept: 'ENG',
      desig: 'ENG-MGR',
      status: 'ACTIVE',
      joinDate: utcDate(2023, 2, 1),
      role: 'manager',
      shift: generalShift,
      baseSalary: 7800,
      managerEmail: 'admin@acme.com',
    },
    {
      code: 'EMP-1004',
      firstName: 'Elena',
      lastName: 'Rostova',
      email: 'payroll@acme.com',
      phone: '+1-555-0104',
      dept: 'FIN',
      desig: 'SR-PAY',
      status: 'ACTIVE',
      joinDate: utcDate(2023, 5, 10),
      role: 'payroll-officer',
      shift: generalShift,
      baseSalary: 5600,
      managerEmail: 'admin@acme.com',
    },
    {
      code: 'EMP-1005',
      firstName: 'Liam',
      lastName: 'Brooks',
      email: 'recruiter@acme.com',
      phone: '+1-555-0105',
      dept: 'HR',
      desig: 'TA-LEAD',
      status: 'ACTIVE',
      joinDate: utcDate(2023, 8, 21),
      role: 'recruiter',
      shift: generalShift,
      baseSalary: 5200,
      managerEmail: 'hr@acme.com',
    },
    {
      code: 'EMP-1006',
      firstName: 'Aarav',
      lastName: 'Mehta',
      email: 'employee@acme.com',
      phone: '+1-555-0106',
      dept: 'ENG',
      desig: 'SR-SWE',
      status: 'ACTIVE',
      joinDate: utcDate(2024, 1, 8),
      role: 'employee',
      shift: generalShift,
      baseSalary: 6200,
      managerEmail: 'manager@acme.com',
    },
    {
      code: 'EMP-1007',
      firstName: 'Sofia',
      lastName: 'Chen',
      email: 'sofia.chen@acme.com',
      phone: '+1-555-0107',
      dept: 'PRD',
      desig: 'PDES',
      status: 'ACTIVE',
      joinDate: utcDate(2024, 4, 15),
      role: 'employee',
      shift: earlyShift,
      baseSalary: 5800,
      managerEmail: 'manager@acme.com',
    },
    {
      code: 'EMP-1008',
      firstName: 'Dev',
      lastName: 'Kumar',
      email: 'dev.kumar@acme.com',
      phone: '+1-555-0108',
      dept: 'ENG',
      desig: 'DEVOPS',
      status: 'ACTIVE',
      joinDate: utcDate(2024, 9, 2),
      role: 'employee',
      shift: nightShift,
      baseSalary: 6100,
      managerEmail: 'manager@acme.com',
      customWeekendDays: [5, 6], // Demonstrates per-employee custom weekend override (Fri & Sat)
    },
    {
      code: 'EMP-1009',
      firstName: 'Nina',
      lastName: 'Lopez',
      email: 'nina.lopez@acme.com',
      phone: '+1-555-0109',
      dept: 'ENG',
      desig: 'SWE',
      status: 'PREBOARDING',
      joinDate: utcDate(2027, 1, 4),
      role: 'employee',
      shift: generalShift,
      baseSalary: 4900,
      managerEmail: 'manager@acme.com',
    },
    {
      code: 'EMP-1010',
      firstName: 'Owen',
      lastName: 'Wright',
      email: 'owen.wright@acme.com',
      phone: '+1-555-0110',
      dept: 'OPS',
      desig: 'OPS-AN',
      status: 'NOTICE_PERIOD',
      joinDate: utcDate(2023, 11, 6),
      role: 'employee',
      shift: generalShift,
      baseSalary: 4500,
      managerEmail: 'hr@acme.com',
    },
  ];

  const empByEmail = new Map();
  for (const e of empDefs) {
    const employee = await prisma.employee.upsert({
      where: { email: e.email },
      update: {
        firstName: e.firstName,
        lastName: e.lastName,
        departmentId: deptByCode.get(e.dept).id,
        designationId: desigByCode.get(e.desig).id,
        status: e.status,
      },
      create: {
        employeeCode: e.code,
        firstName: e.firstName,
        lastName: e.lastName,
        email: e.email,
        phone: e.phone,
        employmentType: 'FULL_TIME',
        status: e.status,
        joinDate: e.joinDate,
        confirmationDate: e.status === 'PREBOARDING' ? null : addDays(e.joinDate, 90),
        workLocation: e.dept === 'ENG' ? 'Hybrid - San Francisco' : 'Headquarters',
        departmentId: deptByCode.get(e.dept).id,
        designationId: desigByCode.get(e.desig).id,
        bankName: 'First Meridian Bank',
        bankAccountNumber: `XXXX-${e.code.slice(-4)}`,
      },
    });
    empByEmail.set(e.email, employee);

    const user = await prisma.user.upsert({
      where: { email: e.email },
      update: { employeeId: employee.id, isActive: true },
      create: {
        email: e.email,
        passwordHash,
        employeeId: employee.id,
        isActive: true,
      },
    });

    const role = roleBySlug.get(e.role);
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      update: {},
      create: { userId: user.id, roleId: role.id },
    });

    const existingAssignment = await prisma.shiftAssignment.findFirst({
      where: { employeeId: employee.id },
    });
    if (!existingAssignment) {
      await prisma.shiftAssignment.create({
        data: {
          employeeId: employee.id,
          shiftId: e.shift.id,
          effectiveFrom: e.joinDate,
          customWeekendDays: e.customWeekendDays || [],
          notes: e.customWeekendDays?.length ? 'Custom Fri/Sat weekend schedule' : 'Default assigned shift',
        },
      });
    }
  }

  // Link managers & department heads
  for (const e of empDefs) {
    if (e.managerEmail) {
      await prisma.employee.update({
        where: { id: empByEmail.get(e.email).id },
        data: { managerId: empByEmail.get(e.managerEmail).id },
      });
    }
  }
  await prisma.department.update({
    where: { code: 'ENG' },
    data: { headId: empByEmail.get('admin@acme.com').id },
  });
  await prisma.department.update({
    where: { code: 'HR' },
    data: { headId: empByEmail.get('hr@acme.com').id },
  });
  await prisma.department.update({
    where: { code: 'FIN' },
    data: { headId: empByEmail.get('payroll@acme.com').id },
  });

  // 7. Leave Types & Quotas & Requests (2026)
  const leaveTypeDefs = [
    {
      name: 'Annual Leave',
      code: 'ANNUAL',
      description: 'Paid vacation and personal time off. Overdraw allowed up to 5 days subject to policy.',
      isPaid: true,
      defaultAnnualQuota: 18,
      maxCarryForward: 5,
      allowOverdraw: true,
      maxOverdrawDays: 5,
      allowHalfDay: true,
      minNoticeDays: 2,
      color: '#0f766e',
    },
    {
      name: 'Sick Leave',
      code: 'SICK',
      description: 'Paid medical and recovery leave. Overdraw allowed up to 2 days.',
      isPaid: true,
      defaultAnnualQuota: 10,
      maxCarryForward: 0,
      allowOverdraw: true,
      maxOverdrawDays: 2,
      allowHalfDay: true,
      minNoticeDays: 0,
      color: '#dc2626',
    },
    {
      name: 'Casual Leave',
      code: 'CASUAL',
      description: 'Short-notice personal errands. Strict quota, no overdraw permitted.',
      isPaid: true,
      defaultAnnualQuota: 6,
      maxCarryForward: 0,
      allowOverdraw: false,
      maxOverdrawDays: 0,
      allowHalfDay: true,
      minNoticeDays: 0,
      color: '#2563eb',
    },
    {
      name: 'Unpaid Leave (LOP)',
      code: 'UNPAID',
      description: 'Loss-of-pay leave deducted automatically during payroll runs.',
      isPaid: false,
      defaultAnnualQuota: 0,
      maxCarryForward: 0,
      allowOverdraw: true,
      maxOverdrawDays: 30,
      allowHalfDay: true,
      minNoticeDays: 1,
      color: '#64748b',
    },
    {
      name: 'Parental Leave',
      code: 'PARENTAL',
      description: 'Paid maternity/paternity/adoption leave.',
      isPaid: true,
      defaultAnnualQuota: 60,
      maxCarryForward: 0,
      allowOverdraw: false,
      maxOverdrawDays: 0,
      allowHalfDay: false,
      minNoticeDays: 14,
      color: '#7c3aed',
    },
  ];

  const leaveTypeByCode = new Map();
  for (const lt of leaveTypeDefs) {
    const rec = await prisma.leaveType.upsert({
      where: { code: lt.code },
      update: { ...lt },
      create: lt,
    });
    leaveTypeByCode.set(lt.code, rec);
  }

  for (const employee of empByEmail.values()) {
    for (const lt of leaveTypeByCode.values()) {
      await prisma.leaveQuota.upsert({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: employee.id,
            leaveTypeId: lt.id,
            year: 2026,
          },
        },
        update: {},
        create: {
          employeeId: employee.id,
          leaveTypeId: lt.id,
          year: 2026,
          allocatedDays: lt.defaultAnnualQuota,
          carriedForwardDays: lt.code === 'ANNUAL' ? 2 : 0,
          adjustmentDays: 0,
          usedDays: 0,
          pendingDays: 0,
          overdrawnDays: 0,
        },
      });
    }
  }

  // Seed realistic leave history including an overdrawn example for Owen Wright and pending for Aarav
  const existingLeaveCount = await prisma.leaveRequest.count();
  if (existingLeaveCount === 0) {
    const aarav = empByEmail.get('employee@acme.com');
    const sofia = empByEmail.get('sofia.chen@acme.com');
    const owen = empByEmail.get('owen.wright@acme.com');
    const manager = empByEmail.get('manager@acme.com');
    const hr = empByEmail.get('hr@acme.com');

    const annual = leaveTypeByCode.get('ANNUAL');
    const sick = leaveTypeByCode.get('SICK');
    const casual = leaveTypeByCode.get('CASUAL');

    // Aarav: 1 approved, 1 pending, 1 cancelled
    await prisma.leaveRequest.create({
      data: {
        requestNumber: 'LR-2026-0001',
        employeeId: aarav.id,
        leaveTypeId: annual.id,
        startDate: utcDate(2026, 10, 12),
        endDate: utcDate(2026, 10, 14),
        totalDays: 3,
        paidDays: 3,
        overdrawnDays: 0,
        status: 'APPROVED',
        reason: 'Family trip to Oregon coast',
        currentApproverId: manager.id,
        reviewedById: manager.id,
        reviewComment: 'Approved, enjoy your trip!',
        reviewedAt: utcDate(2026, 10, 5),
      },
    });
    await prisma.leaveQuota.update({
      where: { employeeId_leaveTypeId_year: { employeeId: aarav.id, leaveTypeId: annual.id, year: 2026 } },
      data: { usedDays: 3 },
    });

    await prisma.leaveRequest.create({
      data: {
        requestNumber: 'LR-2026-0002',
        employeeId: aarav.id,
        leaveTypeId: casual.id,
        startDate: utcDate(2026, 12, 30),
        endDate: utcDate(2026, 12, 31),
        totalDays: 2,
        paidDays: 2,
        overdrawnDays: 0,
        status: 'PENDING',
        reason: 'Year-end personal travel',
        currentApproverId: manager.id,
      },
    });
    await prisma.leaveQuota.update({
      where: { employeeId_leaveTypeId_year: { employeeId: aarav.id, leaveTypeId: casual.id, year: 2026 } },
      data: { pendingDays: 2 },
    });

    await prisma.leaveRequest.create({
      data: {
        requestNumber: 'LR-2026-0003',
        employeeId: aarav.id,
        leaveTypeId: sick.id,
        startDate: utcDate(2026, 11, 9),
        endDate: utcDate(2026, 11, 9),
        totalDays: 1,
        paidDays: 1,
        overdrawnDays: 0,
        status: 'CANCELLED',
        reason: 'Dental appointment rescheduled',
        cancelledAt: utcDate(2026, 11, 8),
        cancelReason: 'Appointment moved to weekend',
      },
    });

    // Sofia: 1 rejected request
    await prisma.leaveRequest.create({
      data: {
        requestNumber: 'LR-2026-0004',
        employeeId: sofia.id,
        leaveTypeId: annual.id,
        startDate: utcDate(2026, 11, 18),
        endDate: utcDate(2026, 11, 20),
        totalDays: 3,
        paidDays: 3,
        overdrawnDays: 0,
        status: 'REJECTED',
        reason: 'Personal break during design freeze',
        currentApproverId: manager.id,
        reviewedById: manager.id,
        reviewComment: 'Conflicts with Q4 launch review; please reschedule.',
        reviewedAt: utcDate(2026, 11, 12),
      },
    });

    // Owen: overdrawn Annual Leave example (20 entitled: 18 + 2 carried, used 22.5 -> 2.5 overdrawn!)
    await prisma.leaveRequest.create({
      data: {
        requestNumber: 'LR-2026-0005',
        employeeId: owen.id,
        leaveTypeId: annual.id,
        startDate: utcDate(2026, 12, 7),
        endDate: utcDate(2026, 12, 11),
        totalDays: 5,
        paidDays: 2.5,
        overdrawnDays: 2.5,
        status: 'APPROVED',
        reason: 'Relocation and family obligations',
        currentApproverId: hr.id,
        reviewedById: hr.id,
        reviewComment: 'Approved with 2.5 days overdrawn (to be adjusted in final settlement).',
        reviewedAt: utcDate(2026, 12, 2),
      },
    });
    await prisma.leaveQuota.update({
      where: { employeeId_leaveTypeId_year: { employeeId: owen.id, leaveTypeId: annual.id, year: 2026 } },
      data: { usedDays: 22.5, overdrawnDays: 2.5, notes: '2.5 days overdrawn — deduct in offboarding final settlement' },
    });
  }

  // 8. Attendance Records (past 14 days ending Dec 28, 2026)
  const existingAttendance = await prisma.attendanceRecord.count();
  if (existingAttendance === 0) {
    const activeEmployees = [...empByEmail.values()].filter((e) => e.status === 'ACTIVE' || e.status === 'NOTICE_PERIOD');
    const holidayDates = new Set(['2026-12-25']);
    for (let offset = 14; offset >= 1; offset--) {
      const date = utcDate(2026, 12, 28 - offset);
      const iso = date.toISOString().slice(0, 10);
      const dow = date.getUTCDay();
      for (const emp of activeEmployees) {
        const isDev = emp.email === 'dev.kumar@acme.com';
        const weekends = isDev ? [5, 6] : [0, 6];
        const isWeekend = weekends.includes(dow);
        const isHoliday = holidayDates.has(iso);
        const assignedShift = emp.email === 'sofia.chen@acme.com' ? earlyShift : isDev ? nightShift : generalShift;

        if (isWeekend) {
          await prisma.attendanceRecord.create({
            data: {
              employeeId: emp.id,
              shiftId: assignedShift.id,
              date,
              status: 'WEEKEND',
              isWeekend: true,
              source: 'SYSTEM',
            },
          });
          continue;
        }
        if (isHoliday) {
          await prisma.attendanceRecord.create({
            data: {
              employeeId: emp.id,
              shiftId: assignedShift.id,
              date,
              status: 'HOLIDAY',
              isHoliday: true,
              source: 'SYSTEM',
              notes: 'Christmas Day',
            },
          });
          continue;
        }

        const startHour = isDev ? 22 : emp.email === 'sofia.chen@acme.com' ? 6 : 9;
        const isLate = (offset + emp.employeeCode.charCodeAt(7)) % 5 === 0;
        const isWfh = (offset + emp.employeeCode.charCodeAt(7)) % 7 === 0;
        const hasOt = offset === 6 && emp.email === 'employee@acme.com';

        const clockIn = new Date(Date.UTC(2026, 11, 28 - offset, startHour, isLate ? 28 : 2));
        const durationHours = hasOt ? 10.5 : 9;
        const clockOut = new Date(clockIn.getTime() + durationHours * 60 * 60 * 1000);
        const totalMinutes = Math.round((clockOut - clockIn) / 60000);
        const effectiveMinutes = Math.max(0, totalMinutes - assignedShift.breakMinutes);

        await prisma.attendanceRecord.create({
          data: {
            employeeId: emp.id,
            shiftId: assignedShift.id,
            date,
            clockIn,
            clockOut,
            totalMinutes,
            effectiveMinutes,
            breakMinutes: assignedShift.breakMinutes,
            lateMinutes: isLate ? 28 : 0,
            overtimeMinutes: hasOt ? 90 : 0,
            status: isWfh ? 'WORK_FROM_HOME' : isLate ? 'LATE' : 'PRESENT',
            source: 'WEB',
          },
        });
      }
    }

    // Seed one pending regularization request
    const aarav = empByEmail.get('employee@acme.com');
    const targetRec = await prisma.attendanceRecord.findFirst({
      where: { employeeId: aarav.id, status: 'LATE' },
    });
    if (targetRec) {
      await prisma.attendanceRegularization.create({
        data: {
          attendanceRecordId: targetRec.id,
          employeeId: aarav.id,
          date: targetRec.date,
          requestedClockIn: new Date(targetRec.date.getTime() + 9 * 3600000),
          requestedClockOut: new Date(targetRec.date.getTime() + 18 * 3600000),
          reason: 'Was on client sync call at 09:00 before logging into web portal.',
          status: 'PENDING',
        },
      });
    }
  }

  // 9. Checklist Templates (Onboarding & Offboarding)
  const onboardingTemplate = await prisma.checklistTemplate.upsert({
    where: { name: 'Standard Employee Onboarding' },
    update: {},
    create: {
      name: 'Standard Employee Onboarding',
      type: 'ONBOARDING',
      description: 'Default cross-functional onboarding plan for new hires.',
      isDefault: true,
      items: {
        create: [
          { title: 'Collect signed offer letter & identity documents', category: 'HR', ownerRole: 'hr', dueOffsetDays: -3, sortOrder: 1 },
          { title: 'Provision corporate email, SSO & Slack access', category: 'IT', ownerRole: 'it', dueOffsetDays: -1, sortOrder: 2 },
          { title: 'Ship & configure laptop and security keys', category: 'IT', ownerRole: 'it', dueOffsetDays: 0, sortOrder: 3 },
          { title: 'Complete payroll bank & tax details', category: 'FINANCE', ownerRole: 'employee', dueOffsetDays: 2, sortOrder: 4 },
          { title: 'HR orientation & dynamic policy walkthrough', category: 'HR', ownerRole: 'hr', dueOffsetDays: 1, sortOrder: 5 },
          { title: 'Team introduction & 30-60-90 day goals with manager', category: 'MANAGER', ownerRole: 'manager', dueOffsetDays: 5, sortOrder: 6 },
          { title: 'Acknowledge security handbook', category: 'EMPLOYEE', ownerRole: 'employee', dueOffsetDays: 7, isMandatory: false, sortOrder: 7 },
        ],
      },
    },
    include: { items: true },
  });

  const offboardingTemplate = await prisma.checklistTemplate.upsert({
    where: { name: 'Standard Employee Offboarding' },
    update: {},
    create: {
      name: 'Standard Employee Offboarding',
      type: 'OFFBOARDING',
      description: 'Structured exit clearance checklist across IT, HR, Finance, and Manager.',
      isDefault: true,
      items: {
        create: [
          { title: 'Complete knowledge transfer & handover documentation', category: 'MANAGER', ownerRole: 'manager', dueOffsetDays: -5, sortOrder: 1 },
          { title: 'Schedule & document exit interview', category: 'HR', ownerRole: 'hr', dueOffsetDays: -2, sortOrder: 2 },
          { title: 'Reconcile leave balances & overdrawn deductions', category: 'FINANCE', ownerRole: 'finance', dueOffsetDays: -1, sortOrder: 3 },
          { title: 'Return laptop, access badge & company hardware', category: 'IT', ownerRole: 'it', dueOffsetDays: 0, sortOrder: 4 },
          { title: 'Revoke SSO, VPN, email & repository access', category: 'IT', ownerRole: 'it', dueOffsetDays: 0, sortOrder: 5 },
          { title: 'Process final settlement & experience letter', category: 'HR', ownerRole: 'hr', dueOffsetDays: 5, sortOrder: 6 },
        ],
      },
    },
    include: { items: true },
  });

  // Active onboarding plan for Nina Lopez (PREBOARDING)
  const nina = empByEmail.get('nina.lopez@acme.com');
  const existingPlan = await prisma.onboardingPlan.findUnique({ where: { employeeId: nina.id } });
  if (!existingPlan) {
    const hrEmp = empByEmail.get('hr@acme.com');
    const aaravEmp = empByEmail.get('employee@acme.com');
    await prisma.onboardingPlan.create({
      data: {
        employeeId: nina.id,
        templateId: onboardingTemplate.id,
        startDate: nina.joinDate,
        targetCompletionDate: addDays(nina.joinDate, 14),
        status: 'IN_PROGRESS',
        buddyId: aaravEmp.id,
        notes: 'Engineering onboarding cohort — January 2027 start.',
        tasks: {
          create: onboardingTemplate.items.map((item, idx) => ({
            title: item.title,
            description: item.description,
            category: item.category,
            assignedToId: item.category === 'HR' ? hrEmp.id : aaravEmp.id,
            dueDate: addDays(nina.joinDate, item.dueOffsetDays),
            status: idx < 2 ? 'COMPLETED' : idx === 2 ? 'IN_PROGRESS' : 'PENDING',
            completedById: idx < 2 ? hrEmp.id : null,
            completedAt: idx < 2 ? utcDate(2026, 12, 26) : null,
            isMandatory: item.isMandatory,
            sortOrder: item.sortOrder,
          })),
        },
      },
    });
  }

  // Active offboarding case for Owen Wright (NOTICE_PERIOD)
  const owen = empByEmail.get('owen.wright@acme.com');
  const existingOffboarding = await prisma.offboardingCase.findUnique({ where: { employeeId: owen.id } });
  if (!existingOffboarding) {
    const hrEmp = empByEmail.get('hr@acme.com');
    const lwd = utcDate(2027, 1, 8);
    await prisma.offboardingCase.create({
      data: {
        employeeId: owen.id,
        templateId: offboardingTemplate.id,
        type: 'RESIGNATION',
        reason: 'Relocating to another city for family reasons.',
        initiatedById: hrEmp.id,
        resignationDate: utcDate(2026, 12, 9),
        noticePeriodDays: 30,
        lastWorkingDate: lwd,
        status: 'CLEARANCE_PENDING',
        rehireEligible: true,
        leaveEncashmentDays: 0,
        overdrawnLeaveDeductionDays: 2.5,
        pendingSettlementAmount: 3988.64,
        settlementNotes: 'Pro-rated salary minus 2.5 overdrawn Annual Leave days.',
        tasks: {
          create: offboardingTemplate.items.map((item, idx) => ({
            title: item.title,
            category: item.category,
            assignedToId: hrEmp.id,
            dueDate: addDays(lwd, item.dueOffsetDays),
            status: idx < 2 ? 'COMPLETED' : 'PENDING',
            completedById: idx < 2 ? hrEmp.id : null,
            completedAt: idx < 2 ? utcDate(2026, 12, 22) : null,
            isMandatory: item.isMandatory,
            sortOrder: item.sortOrder,
          })),
        },
      },
    });
  }

  // 10. Recruitment
  const existingJobs = await prisma.jobPosting.count();
  if (existingJobs === 0) {
    const engManager = empByEmail.get('manager@acme.com');
    const job1 = await prisma.jobPosting.create({
      data: {
        code: 'REQ-2026-01',
        title: 'Senior Full-Stack Engineer',
        departmentId: deptByCode.get('ENG').id,
        designationId: desigByCode.get('SR-SWE').id,
        hiringManagerId: engManager.id,
        location: 'Hybrid - San Francisco',
        employmentType: 'FULL_TIME',
        openPositions: 2,
        salaryMin: 110000,
        salaryMax: 145000,
        description: 'Build scalable HR and payroll platform services with Node.js, PostgreSQL, and React.',
        requirements: '5+ years Node.js, SQL/PostgreSQL, React, API design.',
        status: 'OPEN',
        closingDate: utcDate(2027, 2, 15),
      },
    });

    const job2 = await prisma.jobPosting.create({
      data: {
        code: 'REQ-2026-02',
        title: 'Staff Product Designer',
        departmentId: deptByCode.get('PRD').id,
        designationId: desigByCode.get('PDES').id,
        hiringManagerId: engManager.id,
        location: 'Remote',
        employmentType: 'FULL_TIME',
        openPositions: 1,
        salaryMin: 105000,
        salaryMax: 135000,
        description: 'Lead end-to-end design systems across employee lifecycle workflows.',
        requirements: 'Portfolio demonstrating enterprise SaaS workflows and Figma systems.',
        status: 'OPEN',
      },
    });

    const c1 = await prisma.candidate.create({
      data: {
        jobPostingId: job1.id,
        firstName: 'Jordan',
        lastName: 'Reyes',
        email: 'jordan.reyes@example.com',
        phone: '+1-555-9001',
        source: 'LinkedIn',
        stage: 'OFFER',
        rating: 5,
        expectedSalary: 128000,
        noticePeriodDays: 14,
        notes: 'Strong system design and PostgreSQL optimization skills.',
      },
    });
    await prisma.jobOffer.create({
      data: {
        candidateId: c1.id,
        offeredSalary: 126000,
        currency: 'USD',
        startDate: utcDate(2027, 1, 18),
        expiresAt: utcDate(2027, 1, 5),
        status: 'ACCEPTED',
        terms: 'Full-time with standard equity grant and hybrid schedule.',
        sentAt: utcDate(2026, 12, 20),
        respondedAt: utcDate(2026, 12, 23),
      },
    });

    const c2 = await prisma.candidate.create({
      data: {
        jobPostingId: job1.id,
        firstName: 'Ananya',
        lastName: 'Iyer',
        email: 'ananya.iyer@example.com',
        phone: '+1-555-9002',
        source: 'Referral',
        stage: 'INTERVIEW',
        rating: 4,
        expectedSalary: 132000,
        noticePeriodDays: 30,
      },
    });
    await prisma.interview.create({
      data: {
        candidateId: c2.id,
        interviewerId: engManager.id,
        roundName: 'Technical Architecture Round',
        scheduledAt: new Date(Date.UTC(2026, 11, 29, 17, 0)),
        durationMinutes: 60,
        mode: 'VIDEO',
        status: 'SCHEDULED',
      },
    });

    await prisma.candidate.createMany({
      data: [
        {
          jobPostingId: job1.id,
          firstName: 'Ethan',
          lastName: 'Park',
          email: 'ethan.park@example.com',
          source: 'Career Page',
          stage: 'SCREENING',
          rating: 4,
          expectedSalary: 120000,
        },
        {
          jobPostingId: job2.id,
          firstName: 'Camila',
          lastName: 'Santos',
          email: 'camila.santos@example.com',
          source: 'Portfolio',
          stage: 'APPLIED',
          expectedSalary: 118000,
        },
        {
          jobPostingId: job2.id,
          firstName: 'Lucas',
          lastName: 'Weber',
          email: 'lucas.weber@example.com',
          source: 'LinkedIn',
          stage: 'REJECTED',
          rating: 2,
          notes: 'Limited B2B SaaS systems experience.',
        },
      ],
    });
  }

  // 11. Payroll Components, Employee Compensation & Nov 2026 Paid Run
  const compDefs = [
    { name: 'House Rent Allowance', code: 'HRA', type: 'EARNING', calculationType: 'PERCENT_OF_BASIC', defaultValue: 30, isTaxable: true },
    { name: 'Transport Allowance', code: 'TRANSPORT', type: 'EARNING', calculationType: 'FIXED', defaultValue: 250, isTaxable: false },
    { name: 'Wellness & Meal Allowance', code: 'MEAL', type: 'EARNING', calculationType: 'FIXED', defaultValue: 200, isTaxable: false },
    { name: 'Income Tax (TDS)', code: 'TAX', type: 'DEDUCTION', calculationType: 'PERCENT_OF_BASIC', defaultValue: 10, isTaxable: false },
    { name: 'Provident Fund', code: 'PF', type: 'DEDUCTION', calculationType: 'PERCENT_OF_BASIC', defaultValue: 8, isTaxable: false },
  ];

  const compByCode = new Map();
  for (const c of compDefs) {
    const rec = await prisma.salaryComponent.upsert({
      where: { code: c.code },
      update: { ...c },
      create: c,
    });
    compByCode.set(c.code, rec);
  }

  for (const e of empDefs) {
    const emp = empByEmail.get(e.email);
    const existingSal = await prisma.employeeSalary.findFirst({
      where: { employeeId: emp.id, isActive: true },
    });
    if (!existingSal) {
      await prisma.employeeSalary.create({
        data: {
          employeeId: emp.id,
          effectiveFrom: e.joinDate,
          baseSalary: e.baseSalary,
          currency: 'USD',
          paymentFrequency: 'MONTHLY',
          isActive: true,
          components: {
            create: [...compByCode.values()].map((c) => ({
              componentId: c.id,
              value: c.defaultValue,
            })),
          },
        },
      });
    }
  }

  // Seed a paid November 2026 payroll run
  const existingRun = await prisma.payrollRun.findUnique({
    where: { month_year: { month: 11, year: 2026 } },
  });
  if (!existingRun) {
    const payrollOfficer = empByEmail.get('payroll@acme.com');
    const activeEmps = [...empByEmail.values()].filter((e) => e.status !== 'PREBOARDING');
    let totalGross = 0;
    let totalDeductions = 0;
    let totalNet = 0;

    const run = await prisma.payrollRun.create({
      data: {
        runCode: 'PR-2026-11',
        month: 11,
        year: 2026,
        periodStart: utcDate(2026, 11, 1),
        periodEnd: utcDate(2026, 11, 30),
        status: 'PAID',
        processedById: payrollOfficer.id,
        approvedById: empByEmail.get('admin@acme.com').id,
        approvedAt: utcDate(2026, 11, 28),
        paidAt: utcDate(2026, 12, 1),
        notes: 'November 2026 monthly payroll disbursed.',
      },
    });

    for (let i = 0; i < activeEmps.length; i++) {
      const emp = activeEmps[i];
      const sal = await prisma.employeeSalary.findFirst({
        where: { employeeId: emp.id, isActive: true },
        include: { components: { include: { component: true } } },
      });
      if (!sal) continue;

      const base = sal.baseSalary;
      const earnings = [{ name: 'Basic Salary', code: 'BASIC', amount: base }];
      const deductions = [];
      let gross = base;
      let ded = 0;
      for (const sc of sal.components) {
        const amt =
          sc.component.calculationType === 'PERCENT_OF_BASIC'
            ? Number(((base * sc.value) / 100).toFixed(2))
            : sc.value;
        if (sc.component.type === 'EARNING') {
          earnings.push({ name: sc.component.name, code: sc.component.code, amount: amt });
          gross += amt;
        } else {
          deductions.push({ name: sc.component.name, code: sc.component.code, amount: amt });
          ded += amt;
        }
      }
      const net = Number((gross - ded).toFixed(2));
      totalGross += gross;
      totalDeductions += ded;
      totalNet += net;

      await prisma.payslip.create({
        data: {
          payrollRunId: run.id,
          employeeId: emp.id,
          payslipNumber: `PS-202611-${String(i + 1).padStart(3, '0')}`,
          workingDays: 20,
          presentDays: 20,
          paidLeaveDays: 0,
          unpaidLeaveDays: 0,
          overdrawnLeaveDays: 0,
          overtimeMinutes: 0,
          baseSalary: base,
          earningsBreakdown: earnings,
          deductionsBreakdown: deductions,
          grossEarnings: Number(gross.toFixed(2)),
          overtimePay: 0,
          lopDeduction: 0,
          overdrawnLeaveDeduction: 0,
          totalDeductions: Number(ded.toFixed(2)),
          netPay: net,
          status: 'PAID',
        },
      });
    }

    await prisma.payrollRun.update({
      where: { id: run.id },
      data: {
        employeeCount: activeEmps.length,
        totalGross: Number(totalGross.toFixed(2)),
        totalDeductions: Number(totalDeductions.toFixed(2)),
        totalNet: Number(totalNet.toFixed(2)),
      },
    });
  }

  // 12. Asset Management (Categories, Inventory & Allocations)
  const assetCatDefs = [
    { name: 'Laptop', code: 'LAPTOP', description: 'Work laptops and notebooks', requiresSerial: true, depreciationMonths: 36 },
    { name: 'Monitor', code: 'MONITOR', description: 'External displays and docks', requiresSerial: true, depreciationMonths: 48 },
    { name: 'Mobile / SIM', code: 'MOBILE', description: 'Company smartphones and SIM cards', requiresSerial: true, depreciationMonths: 24 },
    { name: 'Access Badge', code: 'BADGE', description: 'Office keycards and security fobs', requiresSerial: false, depreciationMonths: null },
    { name: 'Peripherals', code: 'PERIPH', description: 'Headsets, keyboards, mice, and security keys', requiresSerial: false, depreciationMonths: 24 },
  ];
  const catByCode = new Map();
  for (const cat of assetCatDefs) {
    const rec = await prisma.assetCategory.upsert({
      where: { code: cat.code },
      update: { ...cat },
      create: cat,
    });
    catByCode.set(cat.code, rec);
  }

  const existingAssets = await prisma.asset.count();
  if (existingAssets === 0) {
    const adminEmp = empByEmail.get('admin@acme.com');
    const aaravEmp = empByEmail.get('employee@acme.com');
    const sofiaEmp = empByEmail.get('sofia.chen@acme.com');
    const owenEmp = empByEmail.get('owen.wright@acme.com');

    const lap1 = await prisma.asset.create({
      data: {
        assetTag: 'AST-LAP-001',
        name: 'MacBook Pro 14" M4',
        brand: 'Apple',
        model: 'MBP-14-M4-24GB',
        serialNumber: 'C02XYZ001M4',
        categoryId: catByCode.get('LAPTOP').id,
        purchaseDate: utcDate(2025, 3, 15),
        purchaseCost: 2199,
        condition: 'GOOD',
        status: 'ALLOCATED',
      },
    });
    const lap2 = await prisma.asset.create({
      data: {
        assetTag: 'AST-LAP-002',
        name: 'ThinkPad X1 Carbon Gen 12',
        brand: 'Lenovo',
        model: '21KC-004US',
        serialNumber: 'PF4X1GEN1202',
        categoryId: catByCode.get('LAPTOP').id,
        purchaseDate: utcDate(2024, 1, 10),
        purchaseCost: 1650,
        condition: 'GOOD',
        status: 'RETURN_PENDING',
      },
    });
    const mon1 = await prisma.asset.create({
      data: {
        assetTag: 'AST-MON-001',
        name: 'Dell UltraSharp 27" 4K',
        brand: 'Dell',
        model: 'U2723QE',
        serialNumber: 'DL27U4K0001',
        categoryId: catByCode.get('MONITOR').id,
        purchaseDate: utcDate(2025, 6, 1),
        purchaseCost: 620,
        condition: 'NEW',
        status: 'ALLOCATED',
      },
    });
    const badge1 = await prisma.asset.create({
      data: {
        assetTag: 'AST-BDG-010',
        name: 'HQ Access Card #1010',
        brand: 'HID',
        model: 'iClass SE',
        categoryId: catByCode.get('BADGE').id,
        purchaseDate: utcDate(2023, 11, 6),
        purchaseCost: 25,
        condition: 'GOOD',
        status: 'ALLOCATED',
      },
    });
    await prisma.asset.createMany({
      data: [
        {
          assetTag: 'AST-LAP-003',
          name: 'MacBook Air 15" M3',
          brand: 'Apple',
          model: 'MBA-15-M3-16GB',
          serialNumber: 'C02MBA003M3',
          categoryId: catByCode.get('LAPTOP').id,
          purchaseDate: utcDate(2026, 9, 10),
          purchaseCost: 1499,
          condition: 'NEW',
          status: 'AVAILABLE',
        },
        {
          assetTag: 'AST-MON-002',
          name: 'LG UltraFine 27"',
          brand: 'LG',
          model: '27UP850N',
          serialNumber: 'LG27UF0002',
          categoryId: catByCode.get('MONITOR').id,
          purchaseDate: utcDate(2026, 10, 1),
          purchaseCost: 480,
          condition: 'NEW',
          status: 'AVAILABLE',
        },
        {
          assetTag: 'AST-PER-001',
          name: 'Sony WH-1000XM5 Headset',
          brand: 'Sony',
          model: 'WH1000XM5',
          categoryId: catByCode.get('PERIPH').id,
          purchaseDate: utcDate(2026, 8, 20),
          purchaseCost: 349,
          condition: 'NEW',
          status: 'AVAILABLE',
        },
      ],
    });

    await prisma.assetAllocation.createMany({
      data: [
        {
          assetId: lap1.id,
          employeeId: aaravEmp.id,
          allocatedById: adminEmp.id,
          allocatedAt: utcDate(2025, 3, 20),
          allocationCondition: 'NEW',
          accessories: '96W Charger, USB-C Cable, Sleeve',
          acknowledgedAt: utcDate(2025, 3, 21),
          status: 'ACKNOWLEDGED',
        },
        {
          assetId: mon1.id,
          employeeId: sofiaEmp.id,
          allocatedById: adminEmp.id,
          allocatedAt: utcDate(2025, 6, 5),
          allocationCondition: 'NEW',
          accessories: 'USB-C Hub Cable, Stand',
          status: 'ALLOCATED',
        },
        // Owen Wright (NOTICE_PERIOD): pending submission & unreturned badge -> demonstrates Offboarding Asset Gate!
        {
          assetId: lap2.id,
          employeeId: owenEmp.id,
          allocatedById: adminEmp.id,
          allocatedAt: utcDate(2024, 1, 12),
          allocationCondition: 'GOOD',
          accessories: '65W Charger, Carrying Case',
          acknowledgedAt: utcDate(2024, 1, 13),
          submissionRequestedAt: utcDate(2026, 12, 26),
          submissionNote: 'Ready to hand over at HQ IT desk.',
          status: 'SUBMISSION_PENDING',
        },
        {
          assetId: badge1.id,
          employeeId: owenEmp.id,
          allocatedById: adminEmp.id,
          allocatedAt: utcDate(2023, 11, 6),
          allocationCondition: 'NEW',
          status: 'ACKNOWLEDGED',
          acknowledgedAt: utcDate(2023, 11, 6),
        },
      ],
    });
  }

  // Initial audit entry
  const auditCount = await prisma.auditLog.count();
  if (auditCount === 0) {
    await prisma.auditLog.create({
      data: {
        actorEmail: 'system@acme.com',
        action: 'SYSTEM_SEED',
        entityType: 'CompanyPolicy',
        entityId: policy.id,
        summary: 'Initialized default HRMS policy, RBAC roles, shifts, leave types, employees, and historical payroll run.',
      },
    });
  }

  console.log('HRMS seed completed successfully!');
  console.log(`Default password for all demo accounts: ${DEFAULT_PASSWORD}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
