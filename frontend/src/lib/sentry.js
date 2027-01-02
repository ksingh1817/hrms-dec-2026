import * as Sentry from '@sentry/react';

let initialized = false;

export function initFrontendSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (initialized || !dsn) {
    return false;
  }

  const parsedRate = Number(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE);
  const tracesSampleRate = Number.isFinite(parsedRate) ? Math.min(1, Math.max(0, parsedRate)) : 0.1;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE || 'production',
    tracesSampleRate,
    sendDefaultPii: false,
  });

  initialized = true;
  return true;
}

export function captureFrontendException(error, info = {}) {
  if (!initialized) return null;
  return Sentry.captureException(error, { extra: info });
}
