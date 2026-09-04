import type { NextFunction, Request, RequestHandler, Response } from 'express';

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'UNPROCESSABLE'
  | 'AI_SERVICE_UNCONFIGURED'
  | 'AI_SERVICE_UNREACHABLE'
  | 'AI_SERVICE_ERROR'
  | 'MODEL_UNCONFIGURED'
  | 'INTERNAL';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message: string, details?: unknown) {
    return new AppError(400, 'BAD_REQUEST', message, details);
  }

  static notFound(message = 'Not found.') {
    return new AppError(404, 'NOT_FOUND', message);
  }

  /** The AI service address has not been supplied yet. */
  static aiUnconfigured() {
    return new AppError(
      503,
      'AI_SERVICE_UNCONFIGURED',
      'The AI service address is not set. Add AI_SERVICE_URL to backend/.env and restart the API.',
      { setting: 'AI_SERVICE_URL', file: 'backend/.env' },
    );
  }
}

/** Wraps an async handler so rejections reach the error middleware. */
export const asyncHandler =
  <T extends RequestHandler>(handler: T): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };
