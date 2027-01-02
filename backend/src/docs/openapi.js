const uuidParam = (name = 'id', description = 'Resource UUID') => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string', format: 'uuid' },
});

const queryParam = (name, schema, description = '') => ({
  name,
  in: 'query',
  required: false,
  description,
  schema,
});

const jsonBody = (properties, required = [], example = undefined) => ({
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        ...(required.length ? { required } : {}),
        properties,
      },
      ...(example ? { example } : {}),
    },
  },
});

const okResp = (description = 'Success') => ({
  200: {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiSuccess' } } },
  },
  401: { description: 'Unauthorized — missing or invalid Bearer JWT' },
  403: { description: 'Forbidden — missing required RBAC permission' },
});

const createdResp = (description = 'Created') => ({
  201: {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiSuccess' } } },
  },
  400: { description: 'Validation error' },
  401: { description: 'Unauthorized' },
  403: { description: 'Forbidden' },
});

function op(tag, summary, { permission = null, description = '', parameters = [], requestBody = undefined, created = false, publicRoute = false } = {}) {
  const fullDesc = [
    description,
    permission ? `**Permission:** \`${permission}\`` : publicRoute ? '**Public endpoint** (no JWT required)' : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    tags: [tag],
    summary,
    ...(fullDesc ? { description: fullDesc } : {}),
    ...(publicRoute ? { security: [] } : { security: [{ BearerAuth: [] }] }),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses: created ? createdResp() : okResp(),
  };
}

export function buildOpenApiSpec(serverUrl = 'http://localhost:5000') {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Meridian HRMS API',
      version: '1.0.0',
      description:
        'Complete REST API for the Meridian Human Resource Management System (Express.js 5, Prisma ORM, PostgreSQL, JWT RBAC).\n\n' +
        '**How to authenticate:** Call `POST /api/auth/login` with your credentials, copy `data.accessToken`, click **Authorize** (top right), and paste the token.',
    },
    servers: [
      { url: serverUrl, description: 'Current server' },
    ],
    tags: [
      { name: 'Health', description: 'Service & PostgreSQL readiness check' },
      { name: 'Auth', description: 'JWT login, refresh rotation, logout & password management' },
      { name: 'RBAC', description: 'Roles, permissions matrix, user role assignments & status' },
      { name: 'Organization', description: 'Departments, designations & employees directory' },
      { name: 'Policies', description: 'Dynamic company policies (custom weekends, OT, overdraw, TZ) & public holidays' },
      { name: 'Shifts', description: 'Daytime/overnight shifts & effective-dated employee rosters' },
      { name: 'Attendance', description: 'Clock-in/out, timezone-aware logs, manual entries & regularizations' },
      { name: 'Leaves', description: 'Leave types, quotas, overdrawn leaves, preview, apply/approve/reject/cancel' },
      { name: 'Recruitment', description: 'Job postings, candidates, interviews, offers & hire-to-onboarding handoff' },
      { name: 'Onboarding', description: 'Shared checklist templates, onboarding plans & task tracking' },
      { name: 'Offboarding', description: 'Exit cases, settlement preview, asset clearance gate & access revocation' },
      { name: 'Assets', description: 'Asset inventory, categories, atomic allocation, acknowledgment & submission' },
      { name: 'Payroll', description: 'Salary components, compensation, payroll runs (proration/LOP/OT/fees) & payslips' },
      { name: 'Dashboard', description: 'Role-aware overview KPIs & interactive Attendance Calendar' },
      { name: 'Audit', description: 'Filterable system security & operations audit trail' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Paste the JWT accessToken returned by POST /api/auth/login',
        },
      },
      schemas: {
        ApiSuccess: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'object', nullable: true },
            message: { type: 'string' },
          },
        },
        ApiError: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            message: { type: 'string' },
            details: { type: 'array', items: { type: 'object' } },
          },
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      // ---------------- Health ----------------
      '/api/health': {
        get: op('Health', 'API, PostgreSQL & integration readiness check', {
          publicRoute: true,
          description: 'Verifies Express service availability, PostgreSQL latency (`SELECT 1`), uptime, and non-secret integration configuration statuses (email, cloudinary, sentry).',
        }),
      },
      '/api/health/live': {
        get: op('Health', 'Liveness probe', {
          publicRoute: true,
          description: 'Lightweight process liveness probe (no database call). Excluded from verbose request logs.',
        }),
      },
      '/api/health/ready': {
        get: op('Health', 'Readiness probe', {
          publicRoute: true,
          description: 'Full readiness probe verifying PostgreSQL connectivity and latency alongside integration configuration statuses.',
        }),
      },

      // ---------------- Auth ----------------
      '/api/auth/login': {
        post: op('Auth', 'Sign in with email & password', {
          publicRoute: true,
          requestBody: jsonBody(
            { email: { type: 'string', format: 'email' }, password: { type: 'string' } },
            ['email', 'password'],
            { email: 'admin@acme.com', password: 'Password@123' }
          ),
        }),
      },
      '/api/auth/refresh': {
        post: op('Auth', 'Rotate refresh token & issue new access token', {
          publicRoute: true,
          description: 'Atomic rotation with replay reuse detection (revoking all sessions if a revoked token is replayed).',
          requestBody: jsonBody({ refreshToken: { type: 'string' } }, ['refreshToken']),
        }),
      },
      '/api/auth/logout': {
        post: op('Auth', 'Sign out & revoke single refresh token', {
          publicRoute: true,
          requestBody: jsonBody({ refreshToken: { type: 'string' } }),
        }),
      },
      '/api/auth/logout-all': {
        post: op('Auth', 'Revoke all active sessions for current user'),
      },
      '/api/auth/me': {
        get: op('Auth', 'Get authenticated user profile, roles & permissions'),
      },
      '/api/auth/change-password': {
        post: op('Auth', 'Change current password & invalidate older JWTs', {
          requestBody: jsonBody(
            { currentPassword: { type: 'string' }, newPassword: { type: 'string', minLength: 8 } },
            ['currentPassword', 'newPassword']
          ),
        }),
      },

      // ---------------- RBAC ----------------
      '/api/rbac/permissions': {
        get: op('RBAC', 'List all permissions (flat & grouped by module)', { permission: 'roles:read' }),
      },
      '/api/rbac/roles': {
        get: op('RBAC', 'List all roles with permissions & user counts', { permission: 'roles:read' }),
        post: op('RBAC', 'Create custom role', {
          permission: 'roles:manage',
          created: true,
          requestBody: jsonBody(
            {
              name: { type: 'string' },
              slug: { type: 'string' },
              description: { type: 'string' },
              permissionIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
            },
            ['name']
          ),
        }),
      },
      '/api/rbac/roles/{id}': {
        patch: op('RBAC', 'Update role metadata', {
          permission: 'roles:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, description: { type: 'string' } }),
        }),
        delete: op('RBAC', 'Delete custom role (no users assigned)', {
          permission: 'roles:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/rbac/roles/{id}/permissions': {
        put: op('RBAC', 'Sync permissions for a role', {
          permission: 'roles:manage',
          description: 'Super Admin permissions are immutable.',
          parameters: [uuidParam()],
          requestBody: jsonBody(
            { permissionIds: { type: 'array', items: { type: 'string', format: 'uuid' } } },
            ['permissionIds']
          ),
        }),
      },
      '/api/rbac/users': {
        get: op('RBAC', 'List user accounts with assigned roles', { permission: 'roles:read' }),
      },
      '/api/rbac/users/{id}/roles': {
        put: op('RBAC', 'Assign roles to user account', {
          permission: 'roles:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody(
            { roleIds: { type: 'array', items: { type: 'string', format: 'uuid' } } },
            ['roleIds']
          ),
        }),
      },
      '/api/rbac/users/{id}/status': {
        patch: op('RBAC', 'Activate or deactivate user account', {
          permission: 'roles:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ isActive: { type: 'boolean' } }, ['isActive']),
        }),
      },

      // ---------------- Organization ----------------
      '/api/org/departments': {
        get: op('Organization', 'List departments with head & staff count', { permission: 'departments:read' }),
        post: op('Organization', 'Create department', {
          permission: 'departments:manage',
          created: true,
          requestBody: jsonBody(
            {
              name: { type: 'string' },
              code: { type: 'string' },
              description: { type: 'string' },
              headId: { type: 'string', format: 'uuid', nullable: true },
            },
            ['name', 'code']
          ),
        }),
      },
      '/api/org/departments/{id}': {
        patch: op('Organization', 'Update department', {
          permission: 'departments:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, code: { type: 'string' }, description: { type: 'string' }, headId: { type: 'string', format: 'uuid', nullable: true } }),
        }),
        delete: op('Organization', 'Soft-delete (archive) empty department', {
          permission: 'departments:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/departments/{id}/restore': {
        post: op('Organization', 'Restore archived department', {
          permission: 'departments:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/designations': {
        get: op('Organization', 'List designations', { permission: 'departments:read' }),
        post: op('Organization', 'Create designation', {
          permission: 'departments:manage',
          created: true,
          requestBody: jsonBody(
            { title: { type: 'string' }, code: { type: 'string' }, level: { type: 'integer' }, description: { type: 'string' } },
            ['title', 'code']
          ),
        }),
      },
      '/api/org/designations/{id}': {
        patch: op('Organization', 'Update designation', {
          permission: 'departments:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ title: { type: 'string' }, code: { type: 'string' }, level: { type: 'integer' }, description: { type: 'string' } }),
        }),
        delete: op('Organization', 'Soft-delete (archive) unused designation', {
          permission: 'departments:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/designations/{id}/restore': {
        post: op('Organization', 'Restore archived designation', {
          permission: 'departments:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/employees': {
        get: op('Organization', 'Search & list employees (PII redacted unless authorized)', {
          permission: 'employees:read',
          parameters: [
            queryParam('search', { type: 'string' }, 'Name, email, or code'),
            queryParam('departmentId', { type: 'string', format: 'uuid' }),
            queryParam('status', { type: 'string', enum: ['PREBOARDING', 'ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD', 'EXITED', 'TERMINATED'] }),
            queryParam('page', { type: 'integer', default: 1 }),
            queryParam('limit', { type: 'integer', default: 50 }),
          ],
        }),
        post: op('Organization', 'Create employee (auto-assigns shift, leave quotas & login)', {
          permission: 'employees:manage',
          created: true,
          requestBody: jsonBody(
            {
              firstName: { type: 'string' },
              lastName: { type: 'string' },
              email: { type: 'string', format: 'email' },
              phone: { type: 'string' },
              joinDate: { type: 'string', format: 'date' },
              employmentType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'] },
              status: { type: 'string', enum: ['PREBOARDING', 'ACTIVE'] },
              departmentId: { type: 'string', format: 'uuid' },
              designationId: { type: 'string', format: 'uuid' },
              managerId: { type: 'string', format: 'uuid' },
              shiftId: { type: 'string', format: 'uuid' },
              baseSalary: { type: 'number' },
              createLogin: { type: 'boolean', default: true },
            },
            ['firstName', 'lastName', 'email', 'joinDate']
          ),
        }),
      },
      '/api/org/employees/{id}': {
        get: op('Organization', 'Get full employee profile incl. quotas, onboarding, offboarding & assets', {
          permission: 'employees:read',
          description: 'Sensitive PII & compensation fields are stripped unless self or `employees:read_sensitive`.',
          parameters: [uuidParam()],
        }),
        patch: op('Organization', 'Update employee profile (syncs User.email; blocks direct EXITED/TERMINATED)', {
          permission: 'employees:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({
            firstName: { type: 'string' },
            lastName: { type: 'string' },
            phone: { type: 'string' },
            workLocation: { type: 'string' },
            departmentId: { type: 'string', format: 'uuid', nullable: true },
            designationId: { type: 'string', format: 'uuid', nullable: true },
            managerId: { type: 'string', format: 'uuid', nullable: true },
            status: { type: 'string', enum: ['PREBOARDING', 'ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD'] },
          }),
        }),
        delete: op('Organization', 'Soft-delete (archive) employee preserving historical payroll & lifecycle records', {
          permission: 'employees:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/employees/{id}/restore': {
        post: op('Organization', 'Restore archived employee', {
          permission: 'employees:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/employees/{id}/cycles': {
        get: op('Organization', 'Get historical employment cycles with linked onboarding/offboarding records', {
          permission: 'employees:read',
          parameters: [uuidParam()],
        }),
      },
      '/api/org/employees/{id}/rehire': {
        post: op('Organization', 'Rehire exited/terminated employee into a new employment cycle', {
          permission: 'employees:manage',
          parameters: [uuidParam()],
          created: true,
          requestBody: jsonBody(
            {
              joinDate: { type: 'string', format: 'date' },
              employmentType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'] },
              status: { type: 'string', enum: ['PREBOARDING', 'ACTIVE'] },
              createOnboardingPlan: { type: 'boolean' },
              overrideEligibility: { type: 'boolean' },
              notes: { type: 'string' },
            },
            ['joinDate']
          ),
        }),
      },

      // ---------------- Policies ----------------
      '/api/policies/active': {
        get: op('Policies', 'Get active default company policy with holidays', { permission: 'policies:read' }),
      },
      '/api/policies/payroll-window': {
        get: op('Policies', 'Compute payroll period, cutoff date & pay date from active policy', {
          permission: 'policies:read',
          parameters: [queryParam('month', { type: 'integer' }), queryParam('year', { type: 'integer' })],
        }),
      },
      '/api/policies/holidays/optional': {
        get: op('Policies', 'List optional/floating holidays and current employee opt-in status', {
          permission: 'policies:read',
          parameters: [queryParam('year', { type: 'integer' })],
        }),
      },
      '/api/policies/holidays/{id}/opt-in': {
        post: op('Policies', 'Opt in to an optional holiday for current employee', {
          permission: 'policies:read',
          created: true,
          parameters: [uuidParam()],
        }),
        delete: op('Policies', 'Remove optional holiday opt-in for current employee', {
          permission: 'policies:read',
          parameters: [uuidParam()],
        }),
      },
      '/api/policies': {
        get: op('Policies', 'List all company policies', { permission: 'policies:read' }),
        post: op('Policies', 'Create company policy', {
          permission: 'policies:manage',
          created: true,
          requestBody: jsonBody(
            {
              name: { type: 'string' },
              companyName: { type: 'string' },
              timezone: { type: 'string', example: 'Asia/Kolkata' },
              currency: { type: 'string', example: 'USD' },
              weekendDays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, example: [0, 6] },
              workHoursPerDay: { type: 'number', example: 8 },
              overtimeEnabled: { type: 'boolean' },
              overtimeRateMultiplier: { type: 'number', example: 1.5 },
              allowOverdrawnLeaves: { type: 'boolean' },
              maxOverdrawnDays: { type: 'number', example: 5 },
            },
            ['name']
          ),
        }),
      },
      '/api/policies/{id}': {
        patch: op('Policies', 'Update dynamic company policy (weekends, TZ, timing, OT, overdraw)', {
          permission: 'policies:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({
            companyName: { type: 'string' },
            timezone: { type: 'string' },
            weekendDays: { type: 'array', items: { type: 'integer' } },
            workHoursPerDay: { type: 'number' },
            halfDayHours: { type: 'number' },
            defaultGraceMinutes: { type: 'integer' },
            overtimeEnabled: { type: 'boolean' },
            overtimeMinMinutes: { type: 'integer' },
            overtimeRateMultiplier: { type: 'number' },
            allowOverdrawnLeaves: { type: 'boolean' },
            maxOverdrawnDays: { type: 'number' },
            payrollCutoffDay: { type: 'integer' },
            payrollPayDay: { type: 'integer' },
          }),
        }),
      },
      '/api/policies/holidays': {
        get: op('Policies', 'List public holidays', {
          permission: 'policies:read',
          parameters: [
            queryParam('year', { type: 'integer' }),
            queryParam('policyId', { type: 'string', format: 'uuid' }),
          ],
        }),
        post: op('Policies', 'Add public holiday', {
          permission: 'policies:manage',
          created: true,
          requestBody: jsonBody(
            {
              policyId: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              date: { type: 'string', format: 'date' },
              isOptional: { type: 'boolean' },
              isRecurring: { type: 'boolean' },
              description: { type: 'string' },
            },
            ['name', 'date']
          ),
        }),
      },
      '/api/policies/holidays/{id}': {
        patch: op('Policies', 'Update public holiday', {
          permission: 'policies:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, date: { type: 'string', format: 'date' }, isOptional: { type: 'boolean' }, isRecurring: { type: 'boolean' } }),
        }),
        delete: op('Policies', 'Delete public holiday', {
          permission: 'policies:manage',
          parameters: [uuidParam()],
        }),
      },

      // ---------------- Shifts ----------------
      '/api/shifts': {
        get: op('Shifts', 'List shift definitions', { permission: 'shifts:read' }),
        post: op('Shifts', 'Create shift definition', {
          permission: 'shifts:manage',
          created: true,
          requestBody: jsonBody(
            {
              name: { type: 'string' },
              code: { type: 'string' },
              startTime: { type: 'string', example: '09:00' },
              endTime: { type: 'string', example: '18:00' },
              isOvernight: { type: 'boolean' },
              breakMinutes: { type: 'integer' },
              gracePeriodMinutes: { type: 'integer' },
              fullDayHours: { type: 'number' },
              halfDayHours: { type: 'number' },
              color: { type: 'string', example: '#0f766e' },
              isDefault: { type: 'boolean' },
            },
            ['name', 'code', 'startTime', 'endTime']
          ),
        }),
      },
      '/api/shifts/{id}': {
        patch: op('Shifts', 'Update shift definition', {
          permission: 'shifts:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, startTime: { type: 'string' }, endTime: { type: 'string' }, isOvernight: { type: 'boolean' }, isDefault: { type: 'boolean' } }),
        }),
        delete: op('Shifts', 'Soft-delete (archive) shift with no active assignments', {
          permission: 'shifts:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/shifts/{id}/restore': {
        post: op('Shifts', 'Restore archived shift', {
          permission: 'shifts:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/shifts/assignments': {
        get: op('Shifts', 'List employee shift roster assignments', {
          permission: 'shifts:read',
          parameters: [queryParam('employeeId', { type: 'string', format: 'uuid' }), queryParam('shiftId', { type: 'string', format: 'uuid' })],
        }),
        post: op('Shifts', 'Assign shift to employee (with optional weekend override)', {
          permission: 'shifts:manage',
          created: true,
          requestBody: jsonBody(
            {
              employeeId: { type: 'string', format: 'uuid' },
              shiftId: { type: 'string', format: 'uuid' },
              effectiveFrom: { type: 'string', format: 'date' },
              effectiveTo: { type: 'string', format: 'date', nullable: true },
              customWeekendDays: { type: 'array', items: { type: 'integer' } },
              notes: { type: 'string' },
            },
            ['employeeId', 'shiftId', 'effectiveFrom']
          ),
        }),
      },
      '/api/shifts/assignments/{id}': {
        delete: op('Shifts', 'Remove shift assignment', {
          permission: 'shifts:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/shifts/resolve': {
        get: op('Shifts', 'Resolve effective shift & weekend override for employee on a date', {
          permission: 'shifts:read',
          parameters: [queryParam('employeeId', { type: 'string', format: 'uuid' }), queryParam('date', { type: 'string', format: 'date' })],
        }),
      },

      // ---------------- Attendance ----------------
      '/api/attendance/today': {
        get: op('Attendance', 'Get current employee attendance session (handles open overnight shifts)', { permission: 'attendance:clock | attendance:read_own' }),
      },
      '/api/attendance/clock-in': {
        post: op('Attendance', 'Clock in for today', {
          permission: 'attendance:clock',
          created: true,
          requestBody: jsonBody({ workFromHome: { type: 'boolean' }, notes: { type: 'string' } }),
        }),
      },
      '/api/attendance/clock-out': {
        post: op('Attendance', 'Clock out from active session (supports overnight shifts)', {
          permission: 'attendance:clock',
          requestBody: jsonBody({ notes: { type: 'string' } }),
        }),
      },
      '/api/attendance/records': {
        get: op('Attendance', 'List attendance logs & summary (scoped by role)', {
          permission: 'attendance:read_own | attendance:read_team | attendance:read_all',
          parameters: [
            queryParam('year', { type: 'integer' }),
            queryParam('month', { type: 'integer' }),
            queryParam('scope', { type: 'string', enum: ['me', 'all'] }),
            queryParam('employeeId', { type: 'string', format: 'uuid' }),
            queryParam('status', { type: 'string' }),
          ],
        }),
      },
      '/api/attendance/manual': {
        post: op('Attendance', 'Create or override manual attendance record', {
          permission: 'attendance:manage',
          created: true,
          requestBody: jsonBody(
            {
              employeeId: { type: 'string', format: 'uuid' },
              date: { type: 'string', format: 'date' },
              clockIn: { type: 'string', format: 'date-time', nullable: true },
              clockOut: { type: 'string', format: 'date-time', nullable: true },
              status: { type: 'string', enum: ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'WEEKEND', 'HOLIDAY', 'WORK_FROM_HOME'] },
              notes: { type: 'string' },
            },
            ['employeeId', 'date']
          ),
        }),
      },
      '/api/attendance/regularizations': {
        get: op('Attendance', 'List attendance regularization requests', {
          permission: 'attendance:read_own | attendance:read_team | attendance:read_all | attendance:manage',
          parameters: [queryParam('scope', { type: 'string' }), queryParam('status', { type: 'string' })],
        }),
        post: op('Attendance', 'Submit attendance regularization request', {
          permission: 'attendance:clock',
          created: true,
          requestBody: jsonBody(
            {
              date: { type: 'string', format: 'date' },
              requestedClockIn: { type: 'string', format: 'date-time' },
              requestedClockOut: { type: 'string', format: 'date-time' },
              reason: { type: 'string' },
            },
            ['date', 'requestedClockIn', 'requestedClockOut', 'reason']
          ),
        }),
      },
      '/api/attendance/regularizations/{id}/review': {
        post: op('Attendance', 'Approve or reject regularization request (self-review blocked)', {
          permission: 'attendance:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ action: { type: 'string', enum: ['APPROVE', 'REJECT'] }, reviewComment: { type: 'string' } }, ['action']),
        }),
      },

      // ---------------- Leaves ----------------
      '/api/leaves/types': {
        get: op('Leaves', 'List leave types & overdraw rules', { permission: 'leaves:read_own | leaves:read_all | leaves:manage_quotas' }),
        post: op('Leaves', 'Create leave type', {
          permission: 'leaves:manage_quotas',
          created: true,
          requestBody: jsonBody(
            {
              name: { type: 'string' },
              code: { type: 'string' },
              isPaid: { type: 'boolean' },
              defaultAnnualQuota: { type: 'number' },
              maxCarryForward: { type: 'number' },
              allowOverdraw: { type: 'boolean' },
              maxOverdrawDays: { type: 'number' },
              allowHalfDay: { type: 'boolean' },
              minNoticeDays: { type: 'integer' },
              requiresAttachment: { type: 'boolean' },
              color: { type: 'string' },
            },
            ['name', 'code']
          ),
        }),
      },
      '/api/leaves/types/{id}': {
        patch: op('Leaves', 'Update leave type', {
          permission: 'leaves:manage_quotas',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, defaultAnnualQuota: { type: 'number' }, allowOverdraw: { type: 'boolean' }, maxOverdrawDays: { type: 'number' }, isPaid: { type: 'boolean' } }),
        }),
      },
      '/api/leaves/balances': {
        get: op('Leaves', 'Get leave balances incl. overdrawn metrics', {
          permission: 'leaves:read_own | leaves:read_all',
          parameters: [queryParam('year', { type: 'integer' }), queryParam('employeeId', { type: 'string', format: 'uuid' })],
        }),
      },
      '/api/leaves/quotas': {
        get: op('Leaves', 'List organization leave quotas', {
          permission: 'leaves:read_all',
          parameters: [queryParam('year', { type: 'integer' }), queryParam('employeeId', { type: 'string', format: 'uuid' }), queryParam('leaveTypeId', { type: 'string', format: 'uuid' })],
        }),
      },
      '/api/leaves/quotas/initialize-year': {
        post: op('Leaves', 'Initialize annual quotas (with optional carry-forward)', {
          permission: 'leaves:manage_quotas',
          requestBody: jsonBody({ year: { type: 'integer' }, carryForwardFromYear: { type: 'integer', nullable: true } }, ['year']),
        }),
      },
      '/api/leaves/quotas/{id}': {
        patch: op('Leaves', 'Adjust individual leave quota & recompute overdrawn balance', {
          permission: 'leaves:manage_quotas',
          parameters: [uuidParam()],
          requestBody: jsonBody({ allocatedDays: { type: 'number' }, carriedForwardDays: { type: 'number' }, adjustmentDays: { type: 'number' }, notes: { type: 'string' } }),
        }),
      },
      '/api/leaves/preview': {
        post: op('Leaves', 'Preview working days & overdraw split before applying', {
          permission: 'leaves:apply | leaves:read_own',
          requestBody: jsonBody(
            {
              leaveTypeId: { type: 'string', format: 'uuid' },
              startDate: { type: 'string', format: 'date' },
              endDate: { type: 'string', format: 'date' },
              isHalfDay: { type: 'boolean' },
            },
            ['leaveTypeId', 'startDate', 'endDate']
          ),
        }),
      },
      '/api/leaves/requests': {
        get: op('Leaves', 'List leave requests & audit logs (team-scoped)', {
          permission: 'leaves:read_own | leaves:read_team | leaves:read_all | leaves:approve',
          parameters: [
            queryParam('scope', { type: 'string', enum: ['me'] }),
            queryParam('status', { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] }),
            queryParam('employeeId', { type: 'string', format: 'uuid' }),
          ],
        }),
        post: op('Leaves', 'Apply for leave (enforces dynamic weekends, holidays, half-day overlap, notice & overdraw cap)', {
          permission: 'leaves:apply',
          created: true,
          requestBody: jsonBody(
            {
              leaveTypeId: { type: 'string', format: 'uuid' },
              startDate: { type: 'string', format: 'date' },
              endDate: { type: 'string', format: 'date' },
              isHalfDay: { type: 'boolean' },
              halfDaySession: { type: 'string', enum: ['FIRST_HALF', 'SECOND_HALF'] },
              reason: { type: 'string' },
              attachmentUrl: { type: 'string', format: 'uri', nullable: true },
            },
            ['leaveTypeId', 'startDate', 'endDate', 'reason']
          ),
        }),
      },
      '/api/leaves/requests/{id}/approve': {
        post: op('Leaves', 'Approve leave request (syncs ON_LEAVE attendance; blocks self-approval)', {
          permission: 'leaves:approve',
          parameters: [uuidParam()],
          requestBody: jsonBody({ reviewComment: { type: 'string' } }),
        }),
      },
      '/api/leaves/requests/{id}/reject': {
        post: op('Leaves', 'Reject leave request (blocks self-approval)', {
          permission: 'leaves:approve',
          parameters: [uuidParam()],
          requestBody: jsonBody({ reviewComment: { type: 'string' } }),
        }),
      },
      '/api/leaves/requests/{id}/cancel': {
        post: op('Leaves', 'Cancel pending/approved leave & restore quota/attendance', {
          permission: 'leaves:apply | leaves:approve',
          parameters: [uuidParam()],
          requestBody: jsonBody({ cancelReason: { type: 'string' } }),
        }),
      },

      // ---------------- Recruitment ----------------
      '/api/recruitment/jobs': {
        get: op('Recruitment', 'List job postings', { permission: 'recruitment:read' }),
        post: op('Recruitment', 'Create job posting', {
          permission: 'recruitment:manage',
          created: true,
          requestBody: jsonBody(
            { title: { type: 'string' }, departmentId: { type: 'string', format: 'uuid' }, location: { type: 'string' }, openPositions: { type: 'integer' }, description: { type: 'string' }, status: { type: 'string', enum: ['DRAFT', 'OPEN', 'ON_HOLD', 'CLOSED'] } },
            ['title', 'description']
          ),
        }),
      },
      '/api/recruitment/jobs/{id}': {
        patch: op('Recruitment', 'Update job posting / status', {
          permission: 'recruitment:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ title: { type: 'string' }, openPositions: { type: 'integer' }, status: { type: 'string' }, description: { type: 'string' } }),
        }),
      },
      '/api/recruitment/candidates': {
        get: op('Recruitment', 'List candidates with interviews & offers', {
          permission: 'recruitment:read',
          parameters: [queryParam('jobPostingId', { type: 'string', format: 'uuid' }), queryParam('stage', { type: 'string' })],
        }),
        post: op('Recruitment', 'Add candidate to pipeline', {
          permission: 'recruitment:manage',
          created: true,
          requestBody: jsonBody(
            { jobPostingId: { type: 'string', format: 'uuid' }, firstName: { type: 'string' }, lastName: { type: 'string' }, email: { type: 'string', format: 'email' }, source: { type: 'string' }, expectedSalary: { type: 'number' } },
            ['jobPostingId', 'firstName', 'lastName', 'email']
          ),
        }),
      },
      '/api/recruitment/candidates/{id}': {
        patch: op('Recruitment', 'Update candidate details or pipeline stage', {
          permission: 'recruitment:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ stage: { type: 'string', enum: ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN'] }, rating: { type: 'integer' }, notes: { type: 'string' } }),
        }),
      },
      '/api/recruitment/interviews': {
        post: op('Recruitment', 'Schedule interview', {
          permission: 'recruitment:manage',
          created: true,
          requestBody: jsonBody(
            { candidateId: { type: 'string', format: 'uuid' }, interviewerId: { type: 'string', format: 'uuid' }, roundName: { type: 'string' }, scheduledAt: { type: 'string', format: 'date-time' }, durationMinutes: { type: 'integer' }, mode: { type: 'string', enum: ['VIDEO', 'PHONE', 'IN_PERSON'] }, meetingLink: { type: 'string', format: 'uri' } },
            ['candidateId', 'roundName', 'scheduledAt']
          ),
        }),
      },
      '/api/recruitment/interviews/{id}': {
        patch: op('Recruitment', 'Update interview status, score & feedback', {
          permission: 'recruitment:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ status: { type: 'string' }, score: { type: 'integer' }, recommendation: { type: 'string', enum: ['STRONG_HIRE', 'HIRE', 'HOLD', 'NO_HIRE'] }, feedback: { type: 'string' } }),
        }),
      },
      '/api/recruitment/candidates/{id}/offer': {
        post: op('Recruitment', 'Create or update job offer for candidate', {
          permission: 'recruitment:manage',
          created: true,
          parameters: [uuidParam()],
          requestBody: jsonBody(
            { offeredSalary: { type: 'number' }, currency: { type: 'string' }, startDate: { type: 'string', format: 'date' }, status: { type: 'string', enum: ['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED'] }, terms: { type: 'string' } },
            ['offeredSalary', 'startDate']
          ),
        }),
      },
      '/api/recruitment/candidates/{id}/hire': {
        post: op('Recruitment', 'Hire candidate & auto-create Employee, User, Shift, Quotas & Onboarding Plan', {
          permission: 'recruitment:manage',
          created: true,
          parameters: [uuidParam()],
          requestBody: jsonBody({ startDate: { type: 'string', format: 'date' } }),
        }),
      },

      // ---------------- Onboarding ----------------
      '/api/onboarding/templates': {
        get: op('Onboarding', 'List onboarding/offboarding checklist templates', {
          permission: 'onboarding:read',
          parameters: [queryParam('type', { type: 'string', enum: ['ONBOARDING', 'OFFBOARDING'] })],
        }),
        post: op('Onboarding', 'Create checklist template', {
          permission: 'onboarding:manage',
          created: true,
          requestBody: jsonBody(
            {
              name: { type: 'string' },
              type: { type: 'string', enum: ['ONBOARDING', 'OFFBOARDING'] },
              description: { type: 'string' },
              items: { type: 'array', items: { type: 'object' } },
            },
            ['name', 'type', 'items']
          ),
        }),
      },
      '/api/onboarding/templates/{id}': {
        delete: op('Onboarding', 'Soft-delete (archive) checklist template', {
          permission: 'onboarding:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/onboarding/templates/{id}/restore': {
        post: op('Onboarding', 'Restore archived checklist template', {
          permission: 'onboarding:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/onboarding/plans': {
        get: op('Onboarding', 'List onboarding plans (scoped to own for standard employees)', {
          permission: 'onboarding:read_own | onboarding:read',
          parameters: [queryParam('status', { type: 'string' })],
        }),
        post: op('Onboarding', 'Start onboarding plan for employee', {
          permission: 'onboarding:manage',
          created: true,
          requestBody: jsonBody(
            { employeeId: { type: 'string', format: 'uuid' }, templateId: { type: 'string', format: 'uuid' }, startDate: { type: 'string', format: 'date' }, buddyId: { type: 'string', format: 'uuid' } },
            ['employeeId', 'startDate']
          ),
        }),
      },
      '/api/onboarding/tasks/{taskId}': {
        patch: op('Onboarding', 'Update onboarding task status/notes', {
          permission: 'onboarding:manage',
          parameters: [uuidParam('taskId')],
          requestBody: jsonBody({ status: { type: 'string', enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED'] }, notes: { type: 'string' } }, ['status']),
        }),
      },
      '/api/onboarding/plans/{id}/complete': {
        post: op('Onboarding', 'Complete onboarding & promote employee to ACTIVE', {
          permission: 'onboarding:manage',
          parameters: [uuidParam()],
        }),
      },

      // ---------------- Offboarding ----------------
      '/api/offboarding/cases': {
        get: op('Offboarding', 'List offboarding cases with unreturned asset indicators', {
          permission: 'offboarding:read',
          parameters: [queryParam('status', { type: 'string' })],
        }),
        post: op('Offboarding', 'Initiate employee offboarding & move to NOTICE_PERIOD', {
          permission: 'offboarding:manage',
          created: true,
          requestBody: jsonBody(
            { employeeId: { type: 'string', format: 'uuid' }, type: { type: 'string', enum: ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'CONTRACT_END'] }, resignationDate: { type: 'string', format: 'date' }, noticePeriodDays: { type: 'integer' }, reason: { type: 'string' } },
            ['employeeId', 'reason', 'resignationDate']
          ),
        }),
      },
      '/api/offboarding/settlement-preview/{employeeId}': {
        get: op('Offboarding', 'Live final settlement preview (encashment, net overdraw, asset damage fees & unreturned assets)', {
          permission: 'offboarding:read',
          parameters: [uuidParam('employeeId')],
        }),
      },
      '/api/offboarding/cases/{id}': {
        patch: op('Offboarding', 'Update exit interview notes, rating & rehire eligibility', {
          permission: 'offboarding:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ exitInterviewNotes: { type: 'string' }, exitRating: { type: 'integer' }, rehireEligible: { type: 'boolean' }, settlementNotes: { type: 'string' } }),
        }),
      },
      '/api/offboarding/tasks/{taskId}': {
        patch: op('Offboarding', 'Update offboarding clearance task', {
          permission: 'offboarding:manage',
          parameters: [uuidParam('taskId')],
          requestBody: jsonBody({ status: { type: 'string', enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED'] }, notes: { type: 'string' } }, ['status']),
        }),
      },
      '/api/offboarding/cases/{id}/complete': {
        post: op('Offboarding', 'Complete exit (enforces mandatory tasks & Asset Return Gate; revokes JWT tokens)', {
          permission: 'offboarding:manage',
          parameters: [uuidParam()],
        }),
      },

      // ---------------- Assets ----------------
      '/api/assets/summary': {
        get: op('Assets', 'Get asset inventory & pending submission KPIs', { permission: 'assets:read_all | assets:manage' }),
      },
      '/api/assets/categories': {
        get: op('Assets', 'List asset categories', { permission: 'assets:read_own | assets:read_all | assets:manage' }),
        post: op('Assets', 'Create asset category', {
          permission: 'assets:manage',
          created: true,
          requestBody: jsonBody({ name: { type: 'string' }, code: { type: 'string' }, requiresSerial: { type: 'boolean' }, depreciationMonths: { type: 'integer' }, description: { type: 'string' } }, ['name', 'code']),
        }),
      },
      '/api/assets/categories/{id}': {
        patch: op('Assets', 'Update asset category', {
          permission: 'assets:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, requiresSerial: { type: 'boolean' }, description: { type: 'string' } }),
        }),
        delete: op('Assets', 'Soft-delete (archive) empty asset category', {
          permission: 'assets:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/assets/categories/{id}/restore': {
        post: op('Assets', 'Restore archived asset category', {
          permission: 'assets:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/assets': {
        get: op('Assets', 'List & search asset inventory', {
          permission: 'assets:read_all | assets:manage',
          parameters: [queryParam('search', { type: 'string' }), queryParam('status', { type: 'string' }), queryParam('categoryId', { type: 'string', format: 'uuid' })],
        }),
        post: op('Assets', 'Register new asset in inventory', {
          permission: 'assets:manage',
          created: true,
          requestBody: jsonBody(
            { assetTag: { type: 'string' }, name: { type: 'string' }, categoryId: { type: 'string', format: 'uuid' }, brand: { type: 'string' }, model: { type: 'string' }, serialNumber: { type: 'string' }, purchaseCost: { type: 'number' }, condition: { type: 'string' } },
            ['assetTag', 'name', 'categoryId']
          ),
        }),
      },
      '/api/assets/{id}': {
        patch: op('Assets', 'Update asset metadata / status', {
          permission: 'assets:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody({ name: { type: 'string' }, condition: { type: 'string' }, status: { type: 'string' }, location: { type: 'string' } }),
        }),
        delete: op('Assets', 'Soft-delete (archive) asset preserving custody history', {
          permission: 'assets:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/assets/{id}/restore': {
        post: op('Assets', 'Restore archived asset to AVAILABLE', {
          permission: 'assets:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/assets/allocations': {
        get: op('Assets', 'List asset allocations & submission history', {
          permission: 'assets:read_own | assets:read_all | assets:manage',
          parameters: [queryParam('scope', { type: 'string', enum: ['me'] }), queryParam('employeeId', { type: 'string', format: 'uuid' }), queryParam('status', { type: 'string' })],
        }),
      },
      '/api/assets/{id}/allocate': {
        post: op('Assets', 'Atomically allocate AVAILABLE asset to employee', {
          permission: 'assets:manage',
          created: true,
          parameters: [uuidParam()],
          requestBody: jsonBody(
            { employeeId: { type: 'string', format: 'uuid' }, allocationCondition: { type: 'string', enum: ['NEW', 'GOOD', 'FAIR', 'DAMAGED'] }, expectedReturnDate: { type: 'string', format: 'date' }, accessories: { type: 'string' }, allocationNotes: { type: 'string' } },
            ['employeeId']
          ),
        }),
      },
      '/api/assets/allocations/{allocationId}/acknowledge': {
        post: op('Assets', 'Employee acknowledges receipt of allocated asset', {
          permission: 'assets:read_own | assets:manage',
          parameters: [uuidParam('allocationId')],
        }),
      },
      '/api/assets/allocations/{allocationId}/request-submission': {
        post: op('Assets', 'Employee initiates asset return/submission request', {
          permission: 'assets:read_own | assets:manage',
          parameters: [uuidParam('allocationId')],
          requestBody: jsonBody({ submissionNote: { type: 'string' } }),
        }),
      },
      '/api/assets/allocations/{allocationId}/submit': {
        post: op('Assets', 'IT/HR inspects & accepts returned asset (with optional damageFee)', {
          permission: 'assets:manage',
          parameters: [uuidParam('allocationId')],
          requestBody: jsonBody(
            { returnCondition: { type: 'string', enum: ['NEW', 'GOOD', 'FAIR', 'DAMAGED', 'LOST'] }, damageFee: { type: 'number' }, returnNotes: { type: 'string' }, nextAssetStatus: { type: 'string', enum: ['AVAILABLE', 'UNDER_MAINTENANCE', 'LOST', 'RETIRED'] } },
            ['returnCondition']
          ),
        }),
      },

      // ---------------- Payroll ----------------
      '/api/payroll/components': {
        get: op('Payroll', 'List salary earning/deduction components', { permission: 'payroll:read_all' }),
        post: op('Payroll', 'Create salary component', {
          permission: 'payroll:manage',
          created: true,
          requestBody: jsonBody(
            { name: { type: 'string' }, code: { type: 'string' }, type: { type: 'string', enum: ['EARNING', 'DEDUCTION'] }, calculationType: { type: 'string', enum: ['FIXED', 'PERCENT_OF_BASIC'] }, defaultValue: { type: 'number' } },
            ['name', 'code', 'type', 'defaultValue']
          ),
        }),
      },
      '/api/payroll/salaries': {
        get: op('Payroll', 'List active employee compensation packages', { permission: 'payroll:read_all' }),
        post: op('Payroll', 'Assign or update employee base salary', {
          permission: 'payroll:manage',
          created: true,
          requestBody: jsonBody(
            { employeeId: { type: 'string', format: 'uuid' }, baseSalary: { type: 'number' }, effectiveFrom: { type: 'string', format: 'date' }, currency: { type: 'string' } },
            ['employeeId', 'baseSalary', 'effectiveFrom']
          ),
        }),
      },
      '/api/payroll/runs': {
        get: op('Payroll', 'List monthly payroll runs', { permission: 'payroll:read_all' }),
      },
      '/api/payroll/runs/{id}': {
        get: op('Payroll', 'Get payroll run with all payslips', { permission: 'payroll:read_all', parameters: [uuidParam()] }),
        delete: op('Payroll', 'Delete DRAFT payroll run so it can be regenerated', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/payroll/runs/generate': {
        post: op('Payroll', 'Generate monthly payroll run (prorated join/exit, clipped leaves, ABSENT LOP, OT, asset damage fees)', {
          permission: 'payroll:manage',
          created: true,
          requestBody: jsonBody({ month: { type: 'integer', minimum: 1, maximum: 12 }, year: { type: 'integer' }, notes: { type: 'string' } }, ['month', 'year']),
        }),
      },
      '/api/payroll/runs/{id}/approve': {
        post: op('Payroll', 'Approve draft payroll run', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/payroll/runs/{id}/pay': {
        post: op('Payroll', 'Mark approved payroll run as PAID (settles deducted asset fees)', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/payroll/payslips': {
        get: op('Payroll', 'List payslips (own or all)', {
          permission: 'payroll:read_own | payroll:read_all',
          parameters: [queryParam('scope', { type: 'string', enum: ['me'] }), queryParam('employeeId', { type: 'string', format: 'uuid' })],
        }),
      },

      // ---------------- Dashboard ----------------
      '/api/dashboard/summary': {
        get: op('Dashboard', 'Get role-aware dashboard KPIs, charts & action queues', { permission: 'dashboard:read' }),
      },
      '/api/dashboard/attendance-calendar': {
        get: op('Dashboard', 'Get monthly Attendance Calendar (personal or scoped team heatmap)', {
          permission: 'dashboard:read',
          parameters: [
            queryParam('year', { type: 'integer' }),
            queryParam('month', { type: 'integer' }),
            queryParam('scope', { type: 'string', enum: ['me', 'team'] }),
          ],
        }),
      },

      // ---------------- Audit ----------------
      '/api/audit': {
        get: op('Audit', 'Query paginated system audit logs', {
          permission: 'audit:read',
          parameters: [
            queryParam('entityType', { type: 'string' }),
            queryParam('action', { type: 'string' }),
            queryParam('page', { type: 'integer' }),
            queryParam('limit', { type: 'integer' }),
          ],
        }),
      },

      // ---------------- Notifications (Email-only / Nodemailer) ----------------
      '/api/notifications/status': {
        get: op('Notifications', 'Check SMTP email configuration status (non-secret)', {
          permission: 'roles:read | audit:read | roles:manage',
        }),
      },
      '/api/notifications/emails': {
        get: op('Notifications', 'List paginated email delivery logs', {
          permission: 'audit:read | roles:manage',
          parameters: [
            queryParam('page', { type: 'integer' }),
            queryParam('limit', { type: 'integer' }),
            queryParam('status', { type: 'string', enum: ['PENDING', 'SENT', 'FAILED', 'SKIPPED'] }),
            queryParam('templateKey', { type: 'string' }),
            queryParam('search', { type: 'string' }),
          ],
        }),
      },
      '/api/notifications/emails/{id}/retry': {
        post: op('Notifications', 'Retry a failed or skipped email delivery log', {
          permission: 'roles:manage',
          parameters: [uuidParam()],
        }),
      },
      '/api/notifications/emails/retry-failed': {
        post: op('Notifications', 'Bulk-retry failed and skipped emails', {
          permission: 'roles:manage',
        }),
      },
      '/api/notifications/test': {
        post: op('Notifications', 'Send a test SMTP email to verify configuration', {
          permission: 'roles:manage',
          requestBody: jsonBody({ toEmail: { type: 'string', format: 'email' } }),
        }),
      },

      // ---------------- Overtime Approval Workflow ----------------
      '/api/overtime/requests': {
        get: op('Overtime', 'List paginated overtime requests with summary totals', {
          permission: 'attendance:read_own | attendance:read_team | attendance:read_all | payroll:read_all',
          parameters: [
            queryParam('scope', { type: 'string', enum: ['me'] }),
            queryParam('status', { type: 'string', enum: ['PENDING', 'MANAGER_APPROVED', 'APPROVED', 'REJECTED', 'CANCELLED'] }),
            queryParam('category', { type: 'string', enum: ['REGULAR', 'WEEKEND', 'HOLIDAY'] }),
            queryParam('year', { type: 'integer' }),
            queryParam('month', { type: 'integer' }),
            queryParam('page', { type: 'integer' }),
            queryParam('limit', { type: 'integer' }),
          ],
        }),
        post: op('Overtime', 'Submit an overtime request for approval', {
          permission: 'attendance:clock | attendance:manage',
          created: true,
          requestBody: jsonBody(
            {
              employeeId: { type: 'string', format: 'uuid' },
              date: { type: 'string', format: 'date' },
              overtimeMinutes: { type: 'integer' },
              category: { type: 'string', enum: ['REGULAR', 'WEEKEND', 'HOLIDAY'] },
              reason: { type: 'string' },
            },
            ['date', 'overtimeMinutes', 'reason']
          ),
        }),
      },
      '/api/overtime/requests/{id}/review': {
        post: op('Overtime', 'Manager approval or rejection for pending overtime', {
          permission: 'attendance:manage | leaves:approve',
          parameters: [uuidParam()],
          requestBody: jsonBody(
            {
              action: { type: 'string', enum: ['APPROVE', 'REJECT'] },
              approvedMinutes: { type: 'integer' },
              comment: { type: 'string' },
            },
            ['action']
          ),
        }),
      },
      '/api/overtime/requests/{id}/hr-review': {
        post: op('Overtime', 'HR/Payroll final approval, rejection, or authorized exception override', {
          permission: 'payroll:manage | policies:manage',
          parameters: [uuidParam()],
          requestBody: jsonBody(
            {
              action: { type: 'string', enum: ['APPROVE', 'REJECT'] },
              approvedMinutes: { type: 'integer' },
              comment: { type: 'string' },
              isExceptionOverride: { type: 'boolean' },
            },
            ['action']
          ),
        }),
      },
      '/api/overtime/requests/{id}/cancel': {
        post: op('Overtime', 'Cancel a pending or manager-approved overtime request', {
          permission: 'attendance:clock | attendance:manage',
          parameters: [uuidParam()],
        }),
      },

      // ---------------- Cloud File Storage (Cloudinary) ----------------
      '/api/files/status': {
        get: op('Files', 'Check Cloudinary upload readiness, MIME whitelist & size limits', {}),
      },
      '/api/files/sign': {
        post: op('Files', 'Generate signed Cloudinary direct-upload parameters (no API secret exposed)', {
          requestBody: jsonBody({ category: { type: 'string' } }),
        }),
      },
      '/api/files/upload': {
        post: op('Files', 'Upload a validated file (multipart/form-data) to Cloudinary and save FileAsset metadata', { created: true }),
      },
      '/api/files': {
        get: op('Files', 'List paginated uploaded file metadata', {
          parameters: [
            queryParam('page', { type: 'integer' }),
            queryParam('limit', { type: 'integer' }),
            queryParam('category', { type: 'string' }),
            queryParam('entityType', { type: 'string' }),
            queryParam('entityId', { type: 'string' }),
          ],
        }),
      },
      '/api/files/{id}': {
        delete: op('Files', 'Delete file from Cloudinary & soft-delete metadata', { parameters: [uuidParam()] }),
      },

      // ---------------- PDF Document Generation ----------------
      '/api/documents': {
        get: op('Documents', 'List paginated generated PDF document history', {
          parameters: [queryParam('page', { type: 'integer' }), queryParam('limit', { type: 'integer' }), queryParam('type', { type: 'string' }), queryParam('employeeId', { type: 'string', format: 'uuid' })],
        }),
      },
      '/api/documents/payslips/{payslipId}/pdf': {
        get: op('Documents', 'Generate and download branded PDF payslip', {
          permission: 'payroll:read_own | payroll:read_all',
          parameters: [uuidParam('payslipId', 'Payslip UUID')],
        }),
      },
      '/api/documents/generate': {
        post: op('Documents', 'Generate Offer, Experience, Verification, Salary Certificate or Onboarding PDF', {
          permission: 'employees:manage | payroll:manage | recruitment:manage | payroll:read_own',
          requestBody: jsonBody({ type: { type: 'string' }, employeeId: { type: 'string', format: 'uuid' }, storeInCloud: { type: 'boolean' } }, ['type', 'employeeId']),
        }),
      },

      // ---------------- Finance (Variable Pay, Expenses, Loans, NEFT & India Tax) ----------------
      '/api/finance/variable-pay': {
        get: op('Finance', 'List paginated variable pay items', { permission: 'payroll:read_own | payroll:read_all | payroll:manage' }),
        post: op('Finance', 'Create bonus/incentive/commission/arrears item', { permission: 'payroll:manage', created: true }),
      },
      '/api/finance/variable-pay/{id}/review': {
        post: op('Finance', 'Approve or reject variable pay item', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/variable-pay/{id}': {
        delete: op('Finance', 'Remove unpaid variable pay item', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/expenses/categories': {
        get: op('Finance', 'List active expense categories', {}),
        post: op('Finance', 'Create expense category', { permission: 'payroll:manage | policies:manage', created: true }),
      },
      '/api/finance/expenses': {
        get: op('Finance', 'List paginated expense claims', {}),
        post: op('Finance', 'Submit expense claim with optional Cloudinary receipt', { created: true }),
      },
      '/api/finance/expenses/{id}/review': {
        post: op('Finance', 'Approve or reject expense claim', { permission: 'payroll:manage | employees:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/expenses/{id}/mark-paid': {
        post: op('Finance', 'Mark approved expense claim reimbursed', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/loans': {
        get: op('Finance', 'List paginated employee loans & salary advances', {}),
        post: op('Finance', 'Request employee loan or salary advance', { created: true }),
      },
      '/api/finance/loans/{id}/review': {
        post: op('Finance', 'Approve or reject loan request', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/loans/{id}/early-settle': {
        post: op('Finance', 'Early-settle remaining active loan balance', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/bank-exports': {
        get: op('Finance', 'List paginated India NEFT bank export batches', { permission: 'payroll:read_all' }),
      },
      '/api/finance/bank-exports/neft': {
        post: op('Finance', 'Generate RBI/NEFT-compatible disbursement CSV for approved/paid payroll run', { permission: 'payroll:manage' }),
      },
      '/api/finance/bank-exports/{id}/reconcile': {
        patch: op('Finance', 'Update NEFT bank export reconciliation status', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/tax/configs': {
        get: op('Finance', 'List versioned India statutory tax configs (FY slabs, EPF, ESI, state PT)', { permission: 'payroll:read_own | payroll:read_all | payroll:manage' }),
        post: op('Finance', 'Create effective-dated India tax configuration', { permission: 'payroll:manage', created: true }),
      },
      '/api/finance/tax/configs/{id}': {
        patch: op('Finance', 'Update India statutory tax configuration', { permission: 'payroll:manage', parameters: [uuidParam()] }),
      },
      '/api/finance/tax/profiles': {
        get: op('Finance', 'List employee India tax regime & exemption declarations', { permission: 'payroll:read_own | payroll:read_all | payroll:manage' }),
      },
      '/api/finance/tax/profiles/{employeeId}': {
        put: op('Finance', 'Upsert employee India tax regime, state, PAN & declarations', {
          permission: 'payroll:read_own | payroll:manage',
          parameters: [uuidParam('employeeId', 'Employee UUID')],
        }),
      },
      '/api/finance/tax/preview': {
        post: op('Finance', 'Simulate India statutory tax, EPF, ESI, PT & TDS breakdown', {}),
      },

      // ---------------- Public Careers Portal (Unauthenticated) ----------------
      '/api/careers/config': {
        get: op('Careers', 'Public careers portal config (company name, upload & CAPTCHA flags)', { publicRoute: true }),
      },
      '/api/careers/jobs': {
        get: op('Careers', 'List paginated OPEN public job postings (safe public DTO only)', {
          publicRoute: true,
          parameters: [
            queryParam('page', { type: 'integer' }),
            queryParam('limit', { type: 'integer' }),
            queryParam('search', { type: 'string' }),
            queryParam('employmentType', { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'] }),
            queryParam('departmentId', { type: 'string', format: 'uuid' }),
          ],
        }),
      },
      '/api/careers/jobs/{id}': {
        get: op('Careers', 'Get single OPEN job posting detail', { publicRoute: true, parameters: [uuidParam()] }),
      },
      '/api/careers/jobs/{id}/apply': {
        post: op('Careers', 'Submit public job application (rate-limited, honeypot, optional Turnstile CAPTCHA & resume upload)', {
          publicRoute: true,
          created: true,
          parameters: [uuidParam()],
        }),
      },
      '/api/careers/track/{token}': {
        get: op('Careers', 'Track public application status by opaque tracking token', {
          publicRoute: true,
          parameters: [{ name: 'token', in: 'path', required: true, schema: { type: 'string' } }],
        }),
      },
    },
  };
}
