import { AppError } from '../utils/AppError.js';

/**
 * Express 5-safe Zod validator.
 * Stores validated query/params/body on req.validated so we never mutate read-only req.query.
 */
export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    req.validated = req.validated || {};
    const errors = [];

    if (params) {
      const result = params.safeParse(req.params);
      if (!result.success) {
        errors.push(...formatIssues(result.error.issues, 'params'));
      } else {
        req.validated.params = result.data;
      }
    }

    if (query) {
      const result = query.safeParse(req.query);
      if (!result.success) {
        errors.push(...formatIssues(result.error.issues, 'query'));
      } else {
        req.validated.query = result.data;
      }
    }

    if (body) {
      const result = body.safeParse(req.body ?? {});
      if (!result.success) {
        errors.push(...formatIssues(result.error.issues, 'body'));
      } else {
        req.validated.body = result.data;
        req.body = result.data;
      }
    }

    if (errors.length > 0) {
      return next(AppError.badRequest('Validation failed', errors));
    }

    return next();
  };
}

function formatIssues(issues, location) {
  return issues.map((issue) => ({
    location,
    path: issue.path.join('.'),
    message: issue.message,
  }));
}
