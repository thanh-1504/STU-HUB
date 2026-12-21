import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard as PassportAuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { firstValueFrom, isObservable } from 'rxjs';
import type { UserRole } from '../../generated/prisma/enums';
import { IS_PUBLIC_KEY } from '../../shared/decorators/public.decorator';
import { ROLES_KEY } from '../../shared/decorators/roles.decorator';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { UsersService } from '../users/users.service';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Case-insensitive like Express routing, so /api/v1/MOD/... is still a staff path.
const STAFF_PATH = /^\/api\/v1\/(mod|admin)(\/|$)/i;

@Injectable()
export class AuthGuard extends PassportAuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly users: UsersService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }

    const result = super.canActivate(context);
    await (isObservable(result) ? firstValueFrom(result) : result);

    const req = context.switchToHttp().getRequest<Request>();
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      targets,
    );
    let user = req.user;
    if (!user) throw new AppException(ErrorCode.UNAUTHENTICATED);

    if (!READ_METHODS.has(req.method) || roles || STAFF_PATH.test(req.path)) {
      const state = await this.users.findAuthState(user.id);
      if (!state) throw new AppException(ErrorCode.UNAUTHENTICATED);
      if (state.status === 'BANNED')
        throw new AppException(ErrorCode.ACCOUNT_BANNED);
      user = { id: state.id, role: state.role };
      req.user = user;
    }

    if (roles && !roles.includes(user.role)) {
      throw new AppException(ErrorCode.FORBIDDEN);
    }
    return true;
  }

  handleRequest<TUser = AuthUser>(error: unknown, user: TUser | false): TUser {
    if (error || !user) throw new AppException(ErrorCode.UNAUTHENTICATED);
    return user;
  }
}
