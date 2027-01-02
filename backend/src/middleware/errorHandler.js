import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { captureException } from '../config/sentry.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    ...(req.id ? { requestId: req.id } : {}),
  });
}

export function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let details = err.details;

  // Prisma known request errors
  if (err?.code === 'P2002') {
    statusCode = 409;
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(', ') : 'field';
    message = `A record with this ${target} already exists.`;
  } else if (err?.code === 'P2025') {
    statusCode = 404;
    message = 'Requested record was not found.';
  } else if (err?.code === 'P2003') {
    statusCode = 400;
    message = 'Operation violates a related record reference constraint.';
  } else if (err?.code === 'P2023') {
    statusCode = 400;
    message = 'Malformed identifier format.';
  }

  if (statusCode >= 500 && !err.isOperational) {
    logger.error(
      {
        err,
        category: 'error',
        requestId: req?.id,
        method: req?.method,
        path: req?.originalUrl,
        userId: req?.user?.id,
        prismaCode: err?.code,
      },
      'Unhandled API Error'
    );
    captureException(err, {
      requestId: req?.id,
      userId: req?.user?.id,
      extra: { method: req?.method, path: req?.originalUrl, prismaCode: err?.code },
    });
    if (env.isProd) {
      message = 'Internal server error';
      details = undefined;
    }
  } else if (statusCode >= 400) {
    logger.warn(
      {
        category: 'http_error',
        statusCode,
        requestId: req?.id,
        method: req?.method,
        path: req?.originalUrl,
        userId: req?.user?.id,
        prismaCode: err?.code,
      },
      message
    );
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(req?.id ? { requestId: req.id } : {}),
    ...(details !== undefined ? { details } : {}),
    ...(!env.isProd && statusCode >= 500 ? { stack: err.stack } : {}),
  });
}
