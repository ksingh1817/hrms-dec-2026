import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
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
import swaggerRoutes from './docs/swagger.routes.js';

const app = express();

// Needed behind reverse proxies (Render, Railway, Fly.io, Nginx) for accurate req.ip & rate limiting
app.set('trust proxy', 1);

app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl.split(',').map((s) => s.trim()),
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(morgan(env.isProd ? 'combined' : 'dev'));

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

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      success: true,
      service: 'HRMS API',
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      service: 'HRMS API',
      status: 'degraded',
      database: 'disconnected',
      timestamp: new Date().toISOString(),
      ...(env.isProd ? {} : { error: err.message }),
    });
  }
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

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
