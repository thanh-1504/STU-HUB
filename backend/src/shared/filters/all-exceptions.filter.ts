import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import { AppException, ErrorDetails } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-code';
import { REQUEST_ID_HEADER } from '../middleware/request-id.middleware';

const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  429: ErrorCode.RATE_LIMITED,
  503: ErrorCode.SERVICE_UNAVAILABLE,
};

function frameworkStatus(error: unknown): number | undefined {
  if (error instanceof HttpException) return error.getStatus();
  if (
    error instanceof Error &&
    'statusCode' in error &&
    typeof error.statusCode === 'number'
  ) {
    return error.statusCode;
  }
  return undefined;
}

export function toAppException(error: unknown): AppException {
  if (error instanceof AppException) return error;

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return new AppException(ErrorCode.CONFLICT);
    if (error.code === 'P2025') return new AppException(ErrorCode.NOT_FOUND);
  }

  const status = frameworkStatus(error);
  const code = status === undefined ? undefined : CODE_BY_STATUS[status];
  if (code) return new AppException(code);
  if (status !== undefined && status >= 400 && status < 500) {
    return new AppException(ErrorCode.VALIDATION_FAILED);
  }
  return new AppException(ErrorCode.INTERNAL_ERROR);
}

function readRetryAfter(details: ErrorDetails | undefined) {
  if (!details || Array.isArray(details)) return undefined;
  const value = details.retryAfterSec;
  return typeof value === 'number' ? value : undefined;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const { status, code, message, details } = toAppException(error);

    if (status >= 500) {
      const requestId = String(res.getHeader(REQUEST_ID_HEADER));
      this.logger.error(
        `${code} ${req.method} ${req.path} requestId=${requestId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    if (res.headersSent) {
      res.end();
      return;
    }
    const retryAfterSec = readRetryAfter(details);
    if (retryAfterSec !== undefined) {
      res.setHeader('Retry-After', String(retryAfterSec));
    }
    res.status(status).json({
      success: false,
      error: { code, message, ...(details && { details }) },
    });
  }
}
