import type { CookieOptions, Request, Response } from 'express';
import {
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  REFRESH_TOKEN_TTL_MS,
} from './auth.constants';

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true, // browsers accept Secure cookies on http://localhost too
  sameSite: 'strict',
  path: REFRESH_COOKIE_PATH,
};

export function readRefreshCookie(req: Request): string | undefined {
  const cookies: Record<string, unknown> = req.cookies ?? {};
  const value = cookies[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    ...cookieOptions,
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, cookieOptions);
}
