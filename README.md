# Meridian HRMS — Full-Stack Human Resource Management System

A comprehensive, scalable, modern Human Resource Management System covering the **entire employee lifecycle**: recruitment, onboarding, daily attendance, shifts, dynamic company policies, leaves (quotas, balances & overdrawn leaves), offboarding, payroll, JWT authentication, and granular RBAC.

## Tech Stack

- **Backend**: Express.js 5 (JavaScript ESM), Prisma ORM 6, PostgreSQL, JWT (access + rotating refresh tokens), bcryptjs, Zod, Helmet, CORS, Rate Limiting
- **Frontend**: React 19, Vite 6, Tailwind CSS v4, React Router 7, Recharts, Lucide Icons
- **Testing**: Node.js built-in test runner (`node:test`)

## Architecture

```
december-2026/
├── package.json                  # Convenience root scripts
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma         # Full PostgreSQL relational schema (30 models)
│   │   └── seed.js               # Idempotent demo data for every module & role
│   ├── src/
│   │   ├── app.js                # Express app, security middleware & API routes
│   │   ├── server.js             # Entrypoint with graceful shutdown
│   │   ├── config/               # env.js, prisma.js
│   │   ├── constants/            # permissions.js (RBAC catalog + default roles)
│   │   ├── middleware/           # auth.js, rbac.js, validate.js, errorHandler.js
│   │   ├── utils/                # dates.js, domainLogic.js, policyHelper.js, jwt.js, audit.js
│   │   └── modules/
│   │       ├── auth/             # Login, refresh rotation, logout, me, password change
│   │       ├── rbac/             # Roles, permissions matrix, user role assignment
│   │       ├── organization/     # Departments, designations, employees directory
│   │       ├── policies/         # Dynamic company policies (custom weekends, OT, overdraw) & holidays
│   │       ├── shifts/           # Daytime/overnight shifts & roster assignments w/ weekend overrides
│   │       ├── attendance/       # Clock-in/out, policy evaluation, manual entry, regularizations
│   │       ├── leaves/           # Leave types, quotas, overdrawn tracking, preview, apply/approve/reject/cancel
│   │       ├── recruitment/      # Jobs, candidates, interviews, offers, one-click Hire -> Onboarding
│   │       ├── onboarding/       # Checklist templates, plans, task tracking, complete -> Activate employee
│   │       ├── offboarding/      # Exit cases, clearance tasks, live final settlement preview, revoke access
│   │       ├── payroll/          # Salary components, employee compensation, payroll runs, payslips
│   │       ├── dashboard/        # Executive/role-aware KPIs, charts & action queues
│   │       └── audit/            # Filterable security & operations audit trail
│   └── tests/                    # Pure unit tests (no DB required)
└── frontend/
    └── src/
        ├── lib/                  # API client (auto JWT refresh), AuthContext, formatters
        ├── components/           # Layout shell, UI design system, PermissionGate, ErrorBoundary
        └── pages/                # 14 interactive, permission-aware application pages
```

## Key Features

- **JWT Authentication**: Short-lived access tokens + SHA-256 hashed rotating refresh tokens stored in PostgreSQL, logout-all revocation, password change revokes sessions.
- **RBAC (Roles, Permissions & Control)**: 6 seeded roles (`Super Admin`, `HR Manager`, `Department Manager`, `Payroll Officer`, `Recruiter`, `Employee`), 30+ granular permission codes, custom role creation, and interactive Role × Permission matrix UI.
- **Dynamic Company Policies**: Toggle custom weekend days (e.g. Sat/Sun, Fri/Sat, Sun-only), configure work/half-day hours, grace periods, overtime multiplier, overdrawn leave limits, and manage mandatory/optional/recurring public holidays. Changes dynamically drive attendance, leave day counting, and payroll working days.
- **Shifts & Rosters**: Daytime & overnight shift definitions (visual 24h timeline bar), effective-dated employee shift assignments, and optional per-employee weekend overrides.
- **Attendance**: Live web clock-in/out (with WFH flag), automatic late/early-exit/half-day/overtime evaluation, weekend/holiday awareness, manual admin upsert, and regularization request/approval workflow.
- **Leave Management**: Leave types with paid/unpaid, carry-forward, and overdraw caps; annual quotas; live working-day preview excluding custom weekends & holidays; overdrawn leave split & alerts; complete `PENDING → APPROVED / REJECTED / CANCELLED` workflow with audit logs.
- **Recruitment → Onboarding → Offboarding**: One-click candidate hiring automatically creates Employee (`PREBOARDING`), User account, default Shift, annual Leave Quotas, Salary, and Onboarding Plan. Completing onboarding activates the employee. Completing offboarding calculates leave encashment vs overdrawn leave deduction, marks the employee `EXITED`/`TERMINATED`, deactivates the user, and revokes all refresh tokens.
- **Payroll**: Salary components (fixed & `% of basic`), monthly payroll run generation integrating dynamic working days, attendance overtime pay, unpaid LOP, and overdrawn leave deductions, approval/paid workflow, and itemized payslip viewer.

## Setup Instructions

### 1. Prerequisites
- Node.js 20+ (verified on v22.13.1)
- PostgreSQL 14+ (detected PostgreSQL 18.4 locally)

### 2. Create the PostgreSQL Database
```sql
CREATE DATABASE hrms_december_2026;
```

### 3. Configure Environment
Update `backend/.env` (copied from `backend/.env.example`) with your PostgreSQL credentials:
```env
DATABASE_URL="postgresql://postgres:admin@localhost:5432/hrms_december_2026?schema=public"
```

### 4. Install Dependencies
```bash
npm run install:all
```

### 5. Push Schema, Generate Prisma Client & Seed Data
```bash
npm run prisma:generate
npm run prisma:push
npm run prisma:seed
```
*(Or use `npm run prisma:migrate` if you prefer versioned migration files.)*

### 6. Run Tests
```bash
npm run test:backend
```

### 7. Start Backend & Frontend (Two Terminals)
```bash
npm run dev:backend   # http://localhost:5000 (health: /api/health)
npm run dev:frontend  # http://localhost:5173 (proxies /api -> :5000)
```

## Seeded Demo Accounts

All seeded accounts share the password: **`Password@123`**

| Role | Email | Notes |
| --- | --- | --- |
| Super Admin | `admin@acme.com` | Full unrestricted access |
| HR Manager | `hr@acme.com` | People, policies, shifts, leaves, hiring, exits |
| Department Manager | `manager@acme.com` | Team approvals & attendance |
| Payroll Officer | `payroll@acme.com` | Compensation, payroll runs & payslips |
| Recruiter | `recruiter@acme.com` | Jobs, pipeline, offers & onboarding handoff |
| Employee | `employee@acme.com` | Self-service clock-in, leaves & payslips |

*(Also seeded: `dev.kumar@acme.com` on Night Shift with Fri/Sat custom weekend override; `nina.lopez@acme.com` in `PREBOARDING` with active onboarding tasks; `owen.wright@acme.com` in `NOTICE_PERIOD` with active offboarding case and 2.5 days overdrawn Annual Leave.)*

## API Route Groups

- `POST /api/auth/login`, `/refresh`, `/logout`, `/logout-all`, `/change-password`, `GET /me`
- `GET/POST/PATCH/DELETE /api/rbac/roles`, `PUT /roles/:id/permissions`, `GET /permissions`, `GET /users`, `PUT /users/:id/roles`
- `GET/POST/PATCH /api/org/departments`, `/designations`, `/employees`
- `GET/POST/PATCH /api/policies`, `GET /active`, `GET/POST/PATCH/DELETE /holidays`
- `GET/POST/PATCH/DELETE /api/shifts`, `/assignments`, `GET /resolve`
- `GET /api/attendance/today`, `POST /clock-in`, `/clock-out`, `GET /records`, `POST /manual`, `GET/POST /regularizations`, `POST /regularizations/:id/review`
- `GET/POST/PATCH /api/leaves/types`, `GET /balances`, `GET /quotas`, `POST /quotas/initialize-year`, `PATCH /quotas/:id`, `POST /preview`, `GET/POST /requests`, `POST /requests/:id/approve|reject|cancel`
- `GET/POST/PATCH /api/recruitment/jobs`, `/candidates`, `POST /interviews`, `POST /candidates/:id/offer`, `POST /candidates/:id/hire`
- `GET/POST/DELETE /api/onboarding/templates`, `GET/POST /plans`, `PATCH /tasks/:taskId`, `POST /plans/:id/complete`
- `GET/POST/PATCH /api/offboarding/cases`, `GET /settlement-preview/:employeeId`, `PATCH /tasks/:taskId`, `POST /cases/:id/complete`
- `GET/POST /api/payroll/components`, `/salaries`, `GET /runs`, `GET /runs/:id`, `POST /runs/generate`, `POST /runs/:id/approve|pay`, `GET /payslips`
- `GET /api/dashboard/summary`
- `GET /api/audit`
