import { randomUUID } from 'node:crypto';
import pinoHttp from 'pino-http';
import { logger, requestContext } from '../config/logger.js';

const SAFE_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;

function resolveRequestId(req) {
  const incoming = req.headers['x-request-id'] || req.headers['x-correlation-id'];
  if (typeof incoming === 'string' && SAFE_ID_REGEX.test(incoming.trim())) {
    return incoming.trim();
  }
  return randomUUID();
}

export function attachRequestContext(req, res, next) {
  const requestId = resolveRequestId(req);
  const rawCorr = req.headers['x-correlation-id'];
  const correlationId =
    typeof rawCorr === 'string' && SAFE_ID_REGEX.test(rawCorr.trim()) ? rawCorr.trim() : requestId;

  req.id = requestId;
  req.correlationId = correlationId;
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Correlation-Id', correlationId);

  requestContext.run({ requestId, correlationId }, () => next());
}

export const httpLogger = pinoHttp({
  logger,
  genReqId(req) {
    return req.id || resolveRequestId(req);
  },
  autoLogging: {
    ignore(req) {
      return req.url === '/api/health/live';
    },
  },
  customLogLevel(_req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  customSuccessMessage(req, res) {
    return `${req.method} ${req.url} ${res.statusCode}`;
  },
  customErrorMessage(req, res, err) {
    return `${req.method} ${req.url} ${res.statusCode} - ${err.message}`;
  },
  customProps(req) {
    return {
      category: 'http',
      ...(req.user?.id ? { userId: req.user.id } : {}),
    };
  },
  serializers: {
    req(req) {
      return {
        method: req.method,
        url: req.url,
        remoteAddress: req.remoteAddress,
        userAgent: req.headers?.['user-agent'],
      };
    },
    res(res) {
      return {
        statusCode: res.statusCode,
      };
    },
  },
});
