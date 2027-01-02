import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiSpec } from '../src/docs/openapi.js';

const MODULES_DIR = fileURLToPath(new URL('../src/modules', import.meta.url));

const MODULE_MOUNTS = {
  'auth/auth.routes.js': '/api/auth',
  'rbac/rbac.routes.js': '/api/rbac',
  'organization/organization.routes.js': '/api/org',
  'policies/policies.routes.js': '/api/policies',
  'shifts/shifts.routes.js': '/api/shifts',
  'attendance/attendance.routes.js': '/api/attendance',
  'leaves/leaves.routes.js': '/api/leaves',
  'recruitment/recruitment.routes.js': '/api/recruitment',
  'onboarding/onboarding.routes.js': '/api/onboarding',
  'offboarding/offboarding.routes.js': '/api/offboarding',
  'payroll/payroll.routes.js': '/api/payroll',
  'dashboard/dashboard.routes.js': '/api/dashboard',
  'assets/assets.routes.js': '/api/assets',
  'audit/audit.routes.js': '/api/audit',
};

describe('OpenAPI 3.0 Swagger coverage', () => {
  it('documents every single Express route across all 14 modules plus /api/health', () => {
    const spec = buildOpenApiSpec('http://localhost:5000');
    assert.ok(spec.paths['/api/health']?.get, 'Missing GET /api/health in OpenAPI spec');

    const missing = [];
    for (const [relFile, mount] of Object.entries(MODULE_MOUNTS)) {
      const fullPath = path.join(MODULES_DIR, relFile);
      const src = fs.readFileSync(fullPath, 'utf8');
      const re = /router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;
      let match;
      while ((match = re.exec(src))) {
        const method = match[1].toLowerCase();
        const subPath = match[2] === '/' ? '' : match[2].replace(/:([A-Za-z0-9_]+)/g, '{$1}');
        const fullApiPath = `${mount}${subPath}`;
        if (!spec.paths[fullApiPath]?.[method]) {
          missing.push(`${method.toUpperCase()} ${fullApiPath}`);
        }
      }
    }

    assert.deepEqual(missing, [], `Missing OpenAPI routes: ${missing.join(', ')}`);
  });
});
