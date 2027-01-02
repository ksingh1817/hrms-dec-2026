import * as Sentry from '@sentry/node';
import { env } from './env.js';
import { logger } from './logger.js';

let initialized = false;

export function initSentry() {
  if (initialized || !env.sentryDsn) {
    return false;
  }

  Sentry.init({
    dsn: env.sentryDsn,
    environment: env.nodeEnv,
    tracesSampleRate: env.sentryTracesSampleRate,
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request?.headers) {
        delete event.request.headers.authorization;
        delete event.request.headers.cookie;
      }
      if (event.request?.data && typeof event.request.data === 'object') {
        const redacted = { ...event.request.data };
        for (const key of ['password', 'currentPassword', 'newPassword', 'refreshToken', 'accessToken', 'bankAccountNumber', 'taxId']) {
          if (key in redacted) redacted[key] = '[Redacted]';
        }
        event.request.data = redacted;
      }
      return event;
    },
  });

  initialized = true;
  logger.info({ category: 'monitoring', provider: 'sentry' }, 'Sentry error monitoring initialized');
  return true;
}

export function isSentryEnabled() {
  return initialized;
}

export function captureException(err, context = {}) {
  if (!initialized) return null;
  return Sentry.withScope((scope) => {
    if (context.requestId) scope.setTag('requestId', context.requestId);
    if (context.userId) scope.setUser({ id: String(context.userId) });
    if (context.extra) scope.setExtras(context.extra);
    return Sentry.captureException(err);
  });
}

export function setupSentryErrorHandler(app) {
  if (!initialized) return;
  if (typeof Sentry.setupExpressErrorHandler === 'function') {
    Sentry.setupExpressErrorHandler(app, {
      shouldHandleError(error) {
        return !error.isOperational || (error.statusCode && error.statusCode >= 500);
      },
    });
  }
}
