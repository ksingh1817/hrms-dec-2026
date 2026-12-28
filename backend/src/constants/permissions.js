export const PERMISSIONS = [
  // Dashboard
  { code: 'dashboard:read', module: 'dashboard', name: 'View Dashboard', description: 'Access dashboard analytics and KPIs' },

  // RBAC & Users
  { code: 'roles:read', module: 'rbac', name: 'View Roles & Permissions', description: 'View roles, permissions, and user assignments' },
  { code: 'roles:manage', module: 'rbac', name: 'Manage Roles & Permissions', description: 'Create, update, delete roles and assign permissions or user roles' },
  { code: 'audit:read', module: 'audit', name: 'View Audit Logs', description: 'Inspect system-wide security and operational audit trail' },

  // Organization & Employees
  { code: 'employees:read', module: 'employees', name: 'View Employees', description: 'Browse employee directory and profiles' },
  { code: 'employees:manage', module: 'employees', name: 'Manage Employees', description: 'Create, update, and manage employee lifecycle records' },
  { code: 'departments:read', module: 'organization', name: 'View Organization', description: 'View departments and designations' },
  { code: 'departments:manage', module: 'organization', name: 'Manage Organization', description: 'Create, update, and delete departments and designations' },

  // Dynamic Company Policies & Holidays
  { code: 'policies:read', module: 'policies', name: 'View Company Policies', description: 'View company policies, custom weekends, and public holidays' },
  { code: 'policies:manage', module: 'policies', name: 'Manage Company Policies', description: 'Edit dynamic company policies, weekend days, overtime, and holidays' },

  // Shifts
  { code: 'shifts:read', module: 'shifts', name: 'View Shifts', description: 'View shift definitions and roster assignments' },
  { code: 'shifts:manage', module: 'shifts', name: 'Manage Shifts', description: 'Create/edit shifts and assign employees to rosters' },

  // Attendance
  { code: 'attendance:clock', module: 'attendance', name: 'Clock In/Out', description: 'Record personal attendance and request regularization' },
  { code: 'attendance:read_own', module: 'attendance', name: 'View Own Attendance', description: 'View personal attendance logs and summaries' },
  { code: 'attendance:read_all', module: 'attendance', name: 'View Team/All Attendance', description: 'View attendance logs for team or organization' },
  { code: 'attendance:manage', module: 'attendance', name: 'Manage Attendance', description: 'Add/edit attendance records manually and approve regularizations' },

  // Leaves
  { code: 'leaves:apply', module: 'leaves', name: 'Apply Leave', description: 'Apply for and cancel own leave requests' },
  { code: 'leaves:read_own', module: 'leaves', name: 'View Own Leaves', description: 'View personal leave balances, quotas, and requests' },
  { code: 'leaves:read_all', module: 'leaves', name: 'View All Leaves', description: 'View team and organization leave requests and balances' },
  { code: 'leaves:approve', module: 'leaves', name: 'Approve/Reject Leaves', description: 'Approve or reject pending leave requests' },
  { code: 'leaves:manage_quotas', module: 'leaves', name: 'Manage Leave Types & Quotas', description: 'Configure leave types, annual quotas, carry-forward, and overdraw limits' },

  // Recruitment
  { code: 'recruitment:read', module: 'recruitment', name: 'View Recruitment', description: 'View job postings, candidates, interviews, and offers' },
  { code: 'recruitment:manage', module: 'recruitment', name: 'Manage Recruitment', description: 'Manage job postings, pipeline stages, interviews, offers, and hiring' },

  // Onboarding
  { code: 'onboarding:read', module: 'onboarding', name: 'View Onboarding', description: 'View onboarding plans, tasks, and templates' },
  { code: 'onboarding:manage', module: 'onboarding', name: 'Manage Onboarding', description: 'Create/edit onboarding templates, plans, and update tasks' },

  // Offboarding
  { code: 'offboarding:read', module: 'offboarding', name: 'View Offboarding', description: 'View offboarding cases, clearance checklists, and templates' },
  { code: 'offboarding:manage', module: 'offboarding', name: 'Manage Offboarding', description: 'Initiate, manage clearance, calculate settlement, and complete exits' },

  // Payroll
  { code: 'payroll:read_own', module: 'payroll', name: 'View Own Payslips', description: 'View personal payslips and salary breakdown' },
  { code: 'payroll:read_all', module: 'payroll', name: 'View All Payroll', description: 'View all employee salaries, payroll runs, and payslips' },
  { code: 'payroll:manage', module: 'payroll', name: 'Manage Payroll', description: 'Configure salary components, assign compensation, run and finalize payroll' },
];

export const ALL_PERMISSION_CODES = PERMISSIONS.map((p) => p.code);

export const DEFAULT_ROLES = [
  {
    name: 'Super Admin',
    slug: 'super-admin',
    description: 'Full unrestricted administrative access across the entire HRMS platform.',
    isSystem: true,
    permissions: ALL_PERMISSION_CODES,
  },
  {
    name: 'HR Manager',
    slug: 'hr-manager',
    description: 'Manages employees, policies, shifts, attendance, leaves, recruitment, onboarding, and offboarding.',
    isSystem: true,
    permissions: [
      'dashboard:read',
      'roles:read',
      'audit:read',
      'employees:read', 'employees:manage',
      'departments:read', 'departments:manage',
      'policies:read', 'policies:manage',
      'shifts:read', 'shifts:manage',
      'attendance:clock', 'attendance:read_own', 'attendance:read_all', 'attendance:manage',
      'leaves:apply', 'leaves:read_own', 'leaves:read_all', 'leaves:approve', 'leaves:manage_quotas',
      'recruitment:read', 'recruitment:manage',
      'onboarding:read', 'onboarding:manage',
      'offboarding:read', 'offboarding:manage',
      'payroll:read_own', 'payroll:read_all',
    ],
  },
  {
    name: 'Department Manager',
    slug: 'manager',
    description: 'Views team directory, approves attendance regularizations and leaves, participates in hiring and onboarding.',
    isSystem: true,
    permissions: [
      'dashboard:read',
      'employees:read',
      'departments:read',
      'policies:read',
      'shifts:read',
      'attendance:clock', 'attendance:read_own', 'attendance:read_all', 'attendance:manage',
      'leaves:apply', 'leaves:read_own', 'leaves:read_all', 'leaves:approve',
      'recruitment:read',
      'onboarding:read',
      'offboarding:read',
      'payroll:read_own',
    ],
  },
  {
    name: 'Payroll Officer',
    slug: 'payroll-officer',
    description: 'Manages salary structures, compensation assignments, payroll processing, and final settlements.',
    isSystem: true,
    permissions: [
      'dashboard:read',
      'employees:read',
      'departments:read',
      'policies:read',
      'shifts:read',
      'attendance:clock', 'attendance:read_own', 'attendance:read_all',
      'leaves:apply', 'leaves:read_own', 'leaves:read_all',
      'offboarding:read',
      'payroll:read_own', 'payroll:read_all', 'payroll:manage',
    ],
  },
  {
    name: 'Recruiter',
    slug: 'recruiter',
    description: 'Manages job postings, candidate pipeline, interviews, offers, and onboarding handoff.',
    isSystem: true,
    permissions: [
      'dashboard:read',
      'employees:read',
      'departments:read',
      'policies:read',
      'shifts:read',
      'attendance:clock', 'attendance:read_own',
      'leaves:apply', 'leaves:read_own',
      'recruitment:read', 'recruitment:manage',
      'onboarding:read', 'onboarding:manage',
      'payroll:read_own',
    ],
  },
  {
    name: 'Employee',
    slug: 'employee',
    description: 'Standard self-service access for attendance, leaves, shifts, policies, and payslips.',
    isSystem: true,
    permissions: [
      'dashboard:read',
      'employees:read',
      'departments:read',
      'policies:read',
      'shifts:read',
      'attendance:clock', 'attendance:read_own',
      'leaves:apply', 'leaves:read_own',
      'onboarding:read',
      'payroll:read_own',
    ],
  },
];
