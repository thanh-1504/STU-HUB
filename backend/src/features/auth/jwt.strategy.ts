import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { UserRole } from '../../generated/prisma/enums';
import type { AuthUser } from '../../shared/types/auth-user';

const accessPayloadSchema = z.object({
  sub: z.uuid(),
  role: z.enum(UserRole),
});

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService<Env, true>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
      algorithms: ['HS256'],
      ignoreExpiration: false,
    });
  }

  validate(payload: unknown): AuthUser | false {
    const parsed = accessPayloadSchema.safeParse(payload);
    return parsed.success
      ? { id: parsed.data.sub, role: parsed.data.role }
      : false;
  }
}
