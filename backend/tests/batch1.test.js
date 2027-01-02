import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Writable } from 'node:stream';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import app from '../src/app.js';
import { createLogger, requestContext } from '../src/config/logger.js';
import { initSentry, isSentryEnabled } from '../src/config/sentry.js';

function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Sec 4: baseline Prisma migration exists without BOM and locks postgresql', () => {
  const migrationPath = fileURLToPath(new URL('../prisma/migrations/0_init/migration.sql', import.meta.url));
  const lockPath = fileURLToPath(new URL('../prisma/migrations/migration_lock.toml', import.meta.url));

  assert.equal(fs.existsSync(migrationPath), true, '0_init/migration.sql must exist');
  assert.equal(fs.existsSync(lockPath), true, 'migration_lock.toml must exist');

  const rawBytes = fs.readFileSync(migrationPath);
  assert.notDeepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'migration.sql must not start with UTF-8 BOM');

  const sql = rawBytes.toString('utf8');
  for (const table of ['users', 'roles', 'employees', 'company_policies', 'assets', 'asset_allocations', 'audit_logs']) {
    assert.match(sql, new RegExp(`CREATE TABLE "${table}"`), `Expected table ${table} in 0_init migration`);
  }

  const lock = fs.readFileSync(lockPath, 'utf8');
  assert.match(lock, /provider\s*=\s*"postgresql"/);
});

test('Sec 21: Pino logger redacts sensitive fields and attaches request context IDs', () => {
  const lines = [];
  const dest = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });

  const testLogger = createLogger({ level: 'info', destination: dest });
  requestContext.run({ requestId: 'req-abc-123', correlationId: 'corr-xyz-789' }, () => {
    testLogger.info(
      {
        password: 'plain-password',
        accessToken: 'jwt-access',
        refreshToken: 'jwt-refresh',
        bankAccountNumber: '123456789012',
        taxId: 'ABCDE1234F',
        req: { headers: { authorization: 'Bearer secret', cookie: 'sid=secret' } },
        nested: { passwordHash: '$2b$10$hash' },
        safeField: 'visible',
      },
      'redaction check'
    );
  });

  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.requestId, 'req-abc-123');
  assert.equal(parsed.correlationId, 'corr-xyz-789');
  assert.equal(parsed.password, '[Redacted]');
  assert.equal(parsed.accessToken, '[Redacted]');
  assert.equal(parsed.refreshToken, '[Redacted]');
  assert.equal(parsed.bankAccountNumber, '[Redacted]');
  assert.equal(parsed.taxId, '[Redacted]');
  assert.equal(parsed.req.headers.authorization, '[Redacted]');
  assert.equal(parsed.req.headers.cookie, '[Redacted]');
  assert.equal(parsed.nested.passwordHash, '[Redacted]');
  assert.equal(parsed.safeField, 'visible');
});

test('Sec 21: Sentry gracefully stays disabled when SENTRY_DSN is unset', () => {
  if (!process.env.SENTRY_DSN) {
    assert.equal(initSentry(), false);
    assert.equal(isSentryEnabled(), false);
  }
});

test('Sec 21 & 22: self-hosted Swagger assets, strict CSP, and liveness/request-id headers work offline', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  // Liveness + auto request ID
  const liveRes = await fetch(`${baseUrl}/api/health/live`);
  assert.equal(liveRes.status, 200);
  const reqIdHeader = liveRes.headers.get('x-request-id');
  assert.ok(reqIdHeader && reqIdHeader.length >= 8, 'Expected generated X-Request-Id header');
  const liveJson = await liveRes.json();
  assert.equal(liveJson.status, 'alive');

  // Request ID propagation
  const propRes = await fetch(`${baseUrl}/api/health/live`, {
    headers: { 'x-request-id': 'trace-test-001' },
  });
  assert.equal(propRes.headers.get('x-request-id'), 'trace-test-001');

  // 404 includes requestId
  const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(notFoundRes.status, 404);
  const notFoundJson = await notFoundRes.json();
  assert.ok(notFoundJson.requestId);

  // Swagger HTML has zero unpkg.com references and serves local assets
  const docsRes = await fetch(`${baseUrl}/api/docs`);
  assert.equal(docsRes.status, 200);
  const csp = docsRes.headers.get('content-security-policy') || '';
  assert.doesNotMatch(csp, /unpkg\.com/);
  assert.match(csp, /script-src 'self'(?!\s*'unsafe-inline')/);

  const html = await docsRes.text();
  assert.doesNotMatch(html, /unpkg\.com/);
  assert.match(html, /\/api\/docs\/assets\/swagger-ui\.css/);
  assert.match(html, /\/api\/docs\/assets\/swagger-ui-bundle\.js/);
  assert.match(html, /\/api\/docs\/swagger-init\.js/);

  for (const assetPath of [
    '/api/docs/assets/swagger-ui.css',
    '/api/docs/assets/swagger-ui-bundle.js',
    '/api/docs/swagger-init.js',
    '/api/docs/openapi.json',
  ]) {
    const assetRes = await fetch(`${baseUrl}${assetPath}`);
    assert.equal(assetRes.status, 200, `Expected 200 for ${assetPath}`);
    // Drain body cleanly to avoid dangling handles
    await assetRes.arrayBuffer();
  }
});
