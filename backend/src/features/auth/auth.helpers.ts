import type { Request, Response } from 'express';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { ClientInfo, SignedIn } from './auth.types';
import { setRefreshCookie } from './refresh-cookie';

export function clientOf(req: Request): ClientInfo {
  return { ip: req.ip ?? 'unknown', userAgent: req.get('user-agent') ?? null };
}

export function sendSession(res: Response, session: SignedIn) {
  setRefreshCookie(res, session.refreshToken);
  return { accessToken: session.accessToken, user: session.user };
}

export function rateLimited(untilMs: number, now: number): AppException {
  return new AppException(ErrorCode.RATE_LIMITED, {
    retryAfterSec: Math.max(1, Math.ceil((untilMs - now) / 1000)),
  });
}
