import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';

import { env } from '../config/env.js';
import { AppError, type ErrorCode } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const notFound: RequestHandler = (req, _res, next) => {
  next(AppError.notFound(`No route matches ${req.method} ${req.originalUrl}.`));
};

function classify(error: unknown): {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
} {
  if (error instanceof AppError) {
    return { status: error.status, code: error.code, message: error.message, details: error.details };
  }

  if (error instanceof ZodError) {
    return {
      status: 400,
      code: 'BAD_REQUEST',
      message: 'The request body is not valid.',
      details: error.issues.map((issue) => ({
        field: issue.path.join('.') || '(root)',
        message: issue.message,
      })),
    };
  }

  if (error instanceof MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `That file is larger than ${env.MAX_UPLOAD_MB} MB.`,
      };
    }
    return { status: 400, code: 'BAD_REQUEST', message: error.message };
  }

  return {
    status: 500,
    code: 'INTERNAL',
    message: 'Something went wrong handling the request.',
  };
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const { status, code, message, details } = classify(error);

  if (status >= 500) {
    logger.error(message, {
      path: `${req.method} ${req.originalUrl}`,
      cause: error instanceof Error ? error.stack : String(error),
    });
  } else {
    logger.warn(message, { path: `${req.method} ${req.originalUrl}`, code });
  }

  if (res.headersSent) {
    res.end();
    return;
  }

  res.status(status).json({
    error: { code, message, ...(details === undefined ? {} : { details }) },
  });
};
