import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import { env } from './env.js';

export const requestContext = new AsyncLocalStorage();

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'tokenHash',
  'bankAccountNumber',
  'taxId',
  'secret',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.tokenHash',
  '*.bankAccountNumber',
  '*.taxId',
  '*.secret',
  '*.apiKey',
];

export function createLogger(options = {}) {
  return pino(
    {
      level: options.level || (env.isTest ? 'silent' : env.logLevel),
      timestamp: pino.stdTimeFunctions.isoTime,
      base: {
        service: 'hrms-api',
        env: env.nodeEnv,
      },
      redact: {
        paths: REDACT_PATHS,
        censor: '[Redacted]',
      },
      mixin() {
        const store = requestContext.getStore();
        if (!store) return {};
        return {
          ...(store.requestId ? { requestId: store.requestId } : {}),
          ...(store.correlationId ? { correlationId: store.correlationId } : {}),
        };
      },
      formatters: {
        level(label) {
          return { level: label };
        },
      },
    },
    options.destination
  );
}

export const logger = createLogger();

export function getRequestId() {
  return requestContext.getStore()?.requestId || null;
}

export function logAuthEvent(event, meta = {}, level = 'info') {
  logger[level]({ category: 'auth', event, ...meta }, `auth:${event}`);
}

export function logJobEvent(jobName, event, meta = {}, level = 'info') {
  logger[level]({ category: 'job', jobName, event, ...meta }, `job:${jobName}:${event}`);
}

export function logDbEvent(event, meta = {}, level = 'error') {
  logger[level]({ category: 'database', event, ...meta }, `db:${event}`);
}
