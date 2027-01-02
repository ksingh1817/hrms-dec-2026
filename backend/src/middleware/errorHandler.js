import { env } from '../config/env.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, _req, res, _next) {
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
    console.error('Unhandled API Error:', err);
    if (env.isProd) {
      message = 'Internal server error';
      details = undefined;
    }
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(details !== undefined ? { details } : {}),
    ...(!env.isProd && statusCode >= 500 ? { stack: err.stack } : {}),
  });
}
