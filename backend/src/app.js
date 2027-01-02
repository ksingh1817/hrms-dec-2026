import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { initSentry, isSentryEnabled, setupSentryErrorHandler } from './config/sentry.js';
import { attachRequestContext, httpLogger } from './middleware/requestLogger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

import authRoutes from './modules/auth/auth.routes.js';
import rbacRoutes from './modules/rbac/rbac.routes.js';
import orgRoutes from './modules/organization/organization.routes.js';
import policiesRoutes from './modules/policies/policies.routes.js';
import shiftsRoutes from './modules/shifts/shifts.routes.js';
import attendanceRoutes from './modules/attendance/attendance.routes.js';
import leavesRoutes from './modules/leaves/leaves.routes.js';
import recruitmentRoutes from './modules/recruitment/recruitment.routes.js';
import onboardingRoutes from './modules/onboarding/onboarding.routes.js';
import offboardingRoutes from './modules/offboarding/offboarding.routes.js';
import payrollRoutes from './modules/payroll/payroll.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import assetsRoutes from './modules/assets/assets.routes.js';
import auditRoutes from './modules/audit/audit.routes.js';
import overtimeRoutes from './modules/overtime/overtime.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import filesRoutes from './modules/files/files.routes.js';
import documentsRoutes from './modules/documents/documents.routes.js';
import financeRoutes from './modules/finance/finance.routes.js';
import careersRoutes from './modules/careers/careers.routes.js';
import swaggerRoutes from './docs/swagger.routes.js';

initSentry();

const app = express();

// Needed behind reverse proxies (Render, Railway, Fly.io, Nginx) for accurate req.ip & rate limiting
app.set('trust proxy', 1);

app.use(attachRequestContext);
app.use(httpLogger);
app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl.split(',').map((s) => s.trim()),
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'X-Correlation-Id'],
  })
);
app.use(express.json({ limit: '2mb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many authentication attempts, please try again later.' },
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Rate limit exceeded, please slow down.' },
});

function buildIntegrationStatuses() {
  return {
    email: env.integrations.smtpConfigured ? 'configured' : 'not_configured',
    cloudinary: env.integrations.cloudinaryConfigured ? 'configured' : 'not_configured',
    sentry: isSentryEnabled() ? 'enabled' : env.integrations.sentryConfigured ? 'configured' : 'disabled',
  };
}

async function runReadinessCheck(res) {
  const startedAt = Date.now();
  const base = {
    service: 'HRMS API',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    integrations: buildIntegrationStatuses(),
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      success: true,
      ...base,
      status: 'ok',
      database: 'connected',
      databaseLatencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      ...base,
      status: 'degraded',
      database: 'disconnected',
      databaseLatencyMs: Date.now() - startedAt,
      ...(env.isProd ? {} : { error: err.message }),
    });
  }
}

app.get('/api/health/live', (_req, res) => {
  res.json({
    success: true,
    service: 'HRMS API',
    status: 'alive',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health/ready', async (_req, res) => {
  await runReadinessCheck(res);
});

app.get('/api/health', async (_req, res) => {
  await runReadinessCheck(res);
});

app.use('/api/docs', swaggerRoutes);
app.use('/api', apiLimiter);
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/rbac', rbacRoutes);
app.use('/api/org', orgRoutes);
app.use('/api/policies', policiesRoutes);
app.use('/api/shifts', shiftsRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/leaves', leavesRoutes);
app.use('/api/recruitment', recruitmentRoutes);
app.use('/api/onboarding', onboardingRoutes);
app.use('/api/offboarding', offboardingRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/assets', assetsRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/overtime', overtimeRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/files', filesRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/careers', careersRoutes);

app.use(notFoundHandler);
setupSentryErrorHandler(app);
app.use(errorHandler);

export default app;
