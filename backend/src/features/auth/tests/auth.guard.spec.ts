import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../../../shared/decorators/public.decorator';
import { ROLES_KEY } from '../../../shared/decorators/roles.decorator';
import { ErrorCode } from '../../../shared/errors/error-code';
import { UsersService } from '../../users/users.service';
import { AuthGuard } from '../auth.guard';
import { JwtStrategy } from '../jwt.strategy';
import { expectAppError, fakeConfig } from './test-helpers';

// Registers the 'jwt' strategy with passport, as the module does.
new JwtStrategy(fakeConfig);

const USER_ID = '0197a000-0000-7000-8000-000000000001';
const jwt = new JwtService({
  secret: 'test-jwt-secret-0123456789abcdefghijkl',
});

function context(
  req: Partial<Request>,
  metadata: Record<string, unknown> = {},
) {
  const reflector = new Reflector();
  jest
    .spyOn(reflector, 'getAllAndOverride')
    .mockImplementation((key: unknown) => metadata[key as string]);
  const ctx = {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({}) }),
  } as unknown as ExecutionContext;
  return { reflector, ctx };
}

function request(
  method: string,
  path: string,
  token?: string,
): Partial<Request> {
  return {
    method,
    path,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  };
}

function guardWith(
  reflector: Reflector,
  state: { role: string; status: string } | null,
) {
  const users = {
    findAuthState: jest
      .fn()
      .mockResolvedValue(state && { id: USER_ID, ...state }),
  };
  return {
    users,
    guard: new AuthGuard(reflector, users as unknown as UsersService),
  };
}

const tokenFor = (role = 'USER') => jwt.sign({ sub: USER_ID, role });

describe('AuthGuard', () => {
  it('lets anyone call a @Public() route', async () => {
    const { reflector, ctx } = context(request('POST', '/api/v1/auth/login'), {
      [IS_PUBLIC_KEY]: true,
    });
    await expect(
      guardWith(reflector, null).guard.canActivate(ctx),
    ).resolves.toBe(true);
  });

  it('refuses a route without a token', async () => {
    const { reflector, ctx } = context(request('GET', '/api/v1/me'));
    await expectAppError(
      guardWith(reflector, null).guard.canActivate(ctx),
      ErrorCode.UNAUTHENTICATED,
    );
  });

  it('refuses a token signed with another secret', async () => {
    const forged = new JwtService({
      secret: 'another-secret-0123456789abcdefghijk',
    }).sign({
      sub: USER_ID,
      role: 'ADMIN',
    });
    const { reflector, ctx } = context(request('GET', '/api/v1/me', forged));
    await expectAppError(
      guardWith(reflector, null).guard.canActivate(ctx),
      ErrorCode.UNAUTHENTICATED,
    );
  });

  it('trusts the token on a read without asking the database', async () => {
    const req = request('GET', '/api/v1/me', tokenFor());
    const { reflector, ctx } = context(req);
    const { guard, users } = guardWith(reflector, null);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(users.findAuthState).not.toHaveBeenCalled();
    expect(req.user).toEqual({ id: USER_ID, role: 'USER' });
  });

  it('refuses a write from a banned user even with a valid token', async () => {
    const { reflector, ctx } = context(
      request('PATCH', '/api/v1/me', tokenFor()),
    );
    await expectAppError(
      guardWith(reflector, {
        role: 'USER',
        status: 'BANNED',
      }).guard.canActivate(ctx),
      ErrorCode.ACCOUNT_BANNED,
    );
  });

  it('allows a write from an active user', async () => {
    const { reflector, ctx } = context(
      request('PATCH', '/api/v1/me', tokenFor()),
    );
    await expect(
      guardWith(reflector, {
        role: 'USER',
        status: 'ACTIVE',
      }).guard.canActivate(ctx),
    ).resolves.toBe(true);
  });

  it('uses the role from the database on /mod, not the one in the token', async () => {
    const { reflector, ctx } = context(
      request('GET', '/api/v1/mod/queue', tokenFor('MODERATOR')),
      {
        [ROLES_KEY]: ['MODERATOR', 'ADMIN'],
      },
    );
    await expectAppError(
      guardWith(reflector, {
        role: 'USER',
        status: 'ACTIVE',
      }).guard.canActivate(ctx),
      ErrorCode.FORBIDDEN,
    );
  });

  it('allows a role route for a listed role', async () => {
    const { reflector, ctx } = context(
      request('GET', '/api/v1/admin/users', tokenFor('ADMIN')),
      {
        [ROLES_KEY]: ['ADMIN'],
      },
    );
    await expect(
      guardWith(reflector, {
        role: 'ADMIN',
        status: 'ACTIVE',
      }).guard.canActivate(ctx),
    ).resolves.toBe(true);
  });

  it('checks the database on /admin even without @Roles', async () => {
    const { reflector, ctx } = context(
      request('GET', '/api/v1/admin/stats', tokenFor('ADMIN')),
    );
    const { guard, users } = guardWith(reflector, {
      role: 'ADMIN',
      status: 'BANNED',
    });
    await expectAppError(guard.canActivate(ctx), ErrorCode.ACCOUNT_BANNED);
    expect(users.findAuthState).toHaveBeenCalledWith(USER_ID);
  });

  it('checks the database on /MOD too, since routing ignores case', async () => {
    const { reflector, ctx } = context(
      request('GET', '/api/v1/MOD/queue', tokenFor('MODERATOR')),
    );
    const { guard, users } = guardWith(reflector, {
      role: 'MODERATOR',
      status: 'BANNED',
    });
    await expectAppError(guard.canActivate(ctx), ErrorCode.ACCOUNT_BANNED);
    expect(users.findAuthState).toHaveBeenCalledWith(USER_ID);
  });
});
