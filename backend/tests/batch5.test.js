import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import app from '../src/app.js';
import { renderEmailTemplate } from '../src/services/emailTemplates.js';

function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Sec 17: Batch 5 migration adds unique trackingToken on candidates without BOM', () => {
  const path = fileURLToPath(
    new URL('../prisma/migrations/20270102160000_batch5_careers_portal/migration.sql', import.meta.url)
  );
  assert.equal(fs.existsSync(path), true);
  const bytes = fs.readFileSync(path);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const sql = bytes.toString('utf8');
  assert.match(sql, /ADD COLUMN "trackingToken" TEXT/);
  assert.match(sql, /CREATE UNIQUE INDEX "candidates_trackingToken_key"/);
});

test('Sec 17: application_received email template includes tracking token and escapes XSS', () => {
  const tpl = renderEmailTemplate('application_received', {
    recipientName: '<img src=x onerror=alert(1)>',
    jobTitle: 'Backend Engineer',
    trackingToken: 'APP-ABCDEF1234',
    appUrl: 'https://hrms.example.com',
  });
  assert.match(tpl.subject, /Backend Engineer/);
  assert.match(tpl.html, /APP-ABCDEF1234/);
  assert.match(tpl.html, /\/careers\?track=APP-ABCDEF1234/);
  assert.doesNotMatch(tpl.html, /<img src=x/i);
});

test('Sec 17: public careers apply blocks honeypot bots and rejects malformed tracking tokens', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  const botRes = await fetch(`${baseUrl}/api/careers/jobs/11111111-1111-4111-8111-111111111111/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      firstName: 'Spam',
      lastName: 'Bot',
      email: 'bot@spam.example',
      website: 'https://spam-link.example',
    }),
  });
  assert.equal(botRes.status, 400);
  const botJson = await botRes.json();
  assert.match(botJson.message, /spam protection/i);

  const badTrack = await fetch(`${baseUrl}/api/careers/track/NOT-A-VALID-TOKEN`);
  assert.equal(badTrack.status, 404);
});
