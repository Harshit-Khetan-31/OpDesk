// The last two middlewares of the app: unknown route → 404, and every thrown error → the contract shape
// { error: { code, message, fields? } } (contracts/API.md "Errors"). Never sends SQL, stack traces or
// Postgres messages. Logs the SQLSTATE and constraint name, never request bodies (they hold patient data).
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, isPgError, toAppError } from '../lib/errors.js';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json(new AppError(404, 'not_found', 'Not found.').toBody());
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err); // Express closes the connection
    return;
  }

  // body-parser errors: malformed JSON (400) and bodies over the size limit (413).
  const type = typeof err === 'object' && err !== null ? (err as { type?: unknown }).type : undefined;
  if (type === 'entity.parse.failed') {
    res.status(400).json(new AppError(400, 'invalid', 'The request body is not valid JSON.').toBody());
    return;
  }
  if (type === 'entity.too.large') {
    res.status(413).json(new AppError(413, 'invalid', 'The request body is too large.').toBody());
    return;
  }

  const appErr = toAppError(err);
  // Postgres messages and details can quote the offending values (a phone number, a name), so for database
  // errors only the SQLSTATE and constraint name are logged. Our own errors log message and stack.
  const pg = isPgError(err) ? { sqlstate: err.code, constraint: err.constraint } : undefined;
  if (appErr.status >= 500) {
    const detail = pg ?? (err instanceof Error ? { message: err.message, stack: err.stack } : { message: String(err) });
    req.log.error({ err: detail }, 'unhandled error');
  } else {
    req.log.info({ code: appErr.code, status: appErr.status, ...pg }, 'request rejected');
  }
  res.status(appErr.status).json(appErr.toBody());
};
