import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env';
import { AppException } from '../../../shared/errors/app.exception';
import type { ErrorCode } from '../../../shared/errors/error-code';
import { HashingService } from '../hashing.service';

export const fakeConfig = {
  get: (name: keyof Env) =>
    ({
      OTP_HASH_SECRET: 'test-otp-secret-0123456789abcdefghijkl',
      JWT_ACCESS_SECRET: 'test-jwt-secret-0123456789abcdefghijkl',
    })[name as string],
} as unknown as ConfigService<Env, true>;

export const hashing = () => new HashingService(fakeConfig);

/** Awaits a promise that must fail with this code; returns the exception for more checks. */
export async function expectAppError(
  promise: Promise<unknown>,
  code: ErrorCode,
): Promise<AppException> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppException);
  const appError = error as AppException;
  expect(appError.code).toBe(code);
  return appError;
}
