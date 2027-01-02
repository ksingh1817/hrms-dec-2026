import 'dotenv/config';

const isProd = process.env.NODE_ENV === 'production';

const accessSecret = process.env.JWT_ACCESS_SECRET;
const refreshSecret = process.env.JWT_REFRESH_SECRET;

if (isProd) {
  if (!accessSecret || !refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.');
  }
  if (accessSecret.length < 32 || refreshSecret.length < 32) {
    throw new Error('JWT secrets must be at least 32 characters long.');
  }
  if (accessSecret === refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.');
  }
  if (!process.env.CLIENT_URL) {
    process.stderr.write('[env] Warning: CLIENT_URL is not set in production; CORS defaults to http://localhost:5173.\n');
  }
}

const parsedSampleRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE);
const sentryTracesSampleRate = Number.isFinite(parsedSampleRate)
  ? Math.min(1, Math.max(0, parsedSampleRate))
  : 0.1;

const smtpHost = process.env.SMTP_HOST || '';
const smtpPort = Number(process.env.SMTP_PORT || 587);
const smtpSecure = String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true';
const smtpUser = process.env.SMTP_USER || '';
const smtpPass = process.env.SMTP_PASS || '';
const smtpFrom = process.env.EMAIL_FROM || (smtpUser ? `Meridian HRMS <${smtpUser}>` : 'Meridian HRMS <noreply@example.com>');
const hasSmtp = Boolean(smtpHost && smtpUser && smtpPass);

const hasCloudinary = Boolean(
  process.env.CLOUDINARY_URL ||
    (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)
);

function parseCloudinaryConfig() {
  if (process.env.CLOUDINARY_URL) {
    try {
      const parsed = new URL(process.env.CLOUDINARY_URL);
      return {
        enabled: true,
        cloudName: parsed.hostname || '',
        apiKey: decodeURIComponent(parsed.username || ''),
        apiSecret: decodeURIComponent(parsed.password || ''),
        folder: process.env.CLOUDINARY_FOLDER || 'meridian-hrms',
      };
    } catch {
      return { enabled: false, cloudName: '', apiKey: '', apiSecret: '', folder: 'meridian-hrms' };
    }
  }
  return {
    enabled: Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
    folder: process.env.CLOUDINARY_FOLDER || 'meridian-hrms',
  };
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  isTest: process.env.NODE_ENV === 'test' || process.argv.some((arg) => arg.includes('--test')),
  port: Number(process.env.PORT || 5000),
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  jwtAccessSecret: accessSecret || 'hrms-dev-access-secret-key-2026-change-me',
  jwtRefreshSecret: refreshSecret || 'hrms-dev-refresh-secret-key-2026-change-me',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  logLevel: process.env.LOG_LEVEL || (isProd ? 'info' : 'debug'),
  sentryDsn: process.env.SENTRY_DSN || '',
  sentryTracesSampleRate,
  smtp: {
    host: smtpHost,
    port: Number.isFinite(smtpPort) ? smtpPort : 587,
    secure: smtpSecure,
    user: smtpUser,
    pass: smtpPass,
    from: smtpFrom,
    enabled: hasSmtp,
  },
  cloudinary: parseCloudinaryConfig(),
  turnstile: {
    enabled: Boolean(process.env.TURNSTILE_SECRET_KEY),
    secretKey: process.env.TURNSTILE_SECRET_KEY || '',
  },
  integrations: {
    smtpConfigured: hasSmtp,
    cloudinaryConfigured: hasCloudinary,
    sentryConfigured: Boolean(process.env.SENTRY_DSN),
    turnstileConfigured: Boolean(process.env.TURNSTILE_SECRET_KEY),
  },
};
