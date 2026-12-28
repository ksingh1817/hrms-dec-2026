import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, requireAnyPermission, requirePermission } from '../src/middleware/rbac.js';

function invokeMiddleware(mw, req) {
  let nextErr = null;
  let nextCalled = false;
  mw(req, {}, (err) => {
    nextCalled = true;
    nextErr = err || null;
  });
  return { nextCalled, nextErr };
}

describe('RBAC permission middleware', () => {
  const employeeUser = {
    id: 'u1',
    isSuperAdmin: false,
    permissions: ['dashboard:read', 'leaves:apply', 'attendance:clock'],
    roleSlugs: ['employee'],
  };
  const adminUser = {
    id: 'u2',
    isSuperAdmin: true,
    permissions: [],
    roleSlugs: ['super-admin'],
  };

  it('allows matching permissions and rejects missing permissions with 403', () => {
    assert.equal(hasPermission(employeeUser, 'leaves:apply'), true);
    assert.equal(hasPermission(employeeUser, 'payroll:manage'), false);

    const ok = invokeMiddleware(requirePermission('leaves:apply'), { user: employeeUser });
    assert.equal(ok.nextErr, null);

    const denied = invokeMiddleware(requirePermission('payroll:manage'), { user: employeeUser });
    assert.equal(denied.nextErr?.statusCode, 403);
  });

  it('grants super-admin unrestricted access', () => {
    const ok = invokeMiddleware(requirePermission('roles:manage', 'payroll:manage'), { user: adminUser });
    assert.equal(ok.nextErr, null);
  });

  it('supports requireAnyPermission correctly', () => {
    const ok = invokeMiddleware(requireAnyPermission('payroll:manage', 'attendance:clock'), { user: employeeUser });
    assert.equal(ok.nextErr, null);

    const denied = invokeMiddleware(requireAnyPermission('payroll:manage', 'roles:manage'), { user: employeeUser });
    assert.equal(denied.nextErr?.statusCode, 403);
  });

  it('returns 401 when unauthenticated', () => {
    const res = invokeMiddleware(requirePermission('dashboard:read'), {});
    assert.equal(res.nextErr?.statusCode, 401);
  });
});
