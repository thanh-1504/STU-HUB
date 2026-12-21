import { HttpException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-code';
import { toAppException } from '../filters/all-exceptions.filter';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('internal detail', {
    code,
    clientVersion: 'test',
  });

describe('toAppException', () => {
  it('keeps an AppException as it is', () => {
    const error = new AppException(ErrorCode.RATE_LIMITED, {
      retryAfterSec: 60,
    });
    expect(toAppException(error)).toBe(error);
  });

  it.each([
    ['Prisma unique violation', prismaError('P2002'), ErrorCode.CONFLICT],
    ['Prisma missing record', prismaError('P2025'), ErrorCode.NOT_FOUND],
    ['other Prisma error', prismaError('P2010'), ErrorCode.INTERNAL_ERROR],
    ['Nest 404', new NotFoundException(), ErrorCode.NOT_FOUND],
    ['other 4xx', new HttpException('x', 415), ErrorCode.VALIDATION_FAILED],
    ['unknown error', new Error('secret'), ErrorCode.INTERNAL_ERROR],
    ['non-error value', 'secret', ErrorCode.INTERNAL_ERROR],
  ])('maps %s', (_name, error, code) => {
    const result = toAppException(error);
    expect(result.code).toBe(code);
    expect(result.message).not.toMatch(/internal detail|secret/);
  });
});
