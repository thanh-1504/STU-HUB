import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../config/env';
import { UsersModule } from '../users/users.module';
import { CleanNotificationsJob } from './clean-notifications.job';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsRepository } from './notifications.repository';
import { NotificationsService } from './notifications.service';
import { SocketAuthService } from './socket-auth.service';

/** Low-level: the features that own the content depend on it, never the other way round. */
@Module({
  imports: [
    UsersModule,
    // Only to check access tokens; `auth` signs them.
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsRepository,
    NotificationsGateway,
    SocketAuthService,
    CleanNotificationsJob,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
