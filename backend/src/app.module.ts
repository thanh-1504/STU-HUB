import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import { validateEnv } from './config/env';
import { AntivirusModule } from './core/antivirus/antivirus.module';
import { HealthModule } from './core/health/health.module';
import { JobsModule } from './core/jobs/jobs.module';
import { MailModule } from './core/mail/mail.module';
import { PrismaModule } from './core/prisma/prisma.module';
import { StorageModule } from './core/storage/storage.module';
import { AuthGuard } from './features/auth/auth.guard';
import { AuthModule } from './features/auth/auth.module';
import { CatalogModule } from './features/catalog/catalog.module';
import { ModerationModule } from './features/moderation/moderation.module';
import { NotificationsModule } from './features/notifications/notifications.module';
import { ReportsModule } from './features/reports/reports.module';
import { ResourcesModule } from './features/resources/resources.module';
import { SavedModule } from './features/saved/saved.module';
import { CommentsModule } from './features/comments/comments.module';
import { SolutionsModule } from './features/solutions/solutions.module';
import { UploadModule } from './features/upload/upload.module';
import { AccountModule } from './features/users/account.module';
import { UsersModule } from './features/users/users.module';
import { VotingModule } from './features/voting/voting.module';
import { AllExceptionsFilter } from './shared/filters/all-exceptions.filter';
import { EnvelopeInterceptor } from './shared/interceptors/envelope.interceptor';
import { AppThrottlerGuard } from './shared/guards/app-throttler.guard';
import { AppZodValidationPipe } from './shared/pipes/app-zod-validation.pipe';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    ThrottlerModule.forRoot({
      throttlers: [
        {
          name: 'default',
          ttl: 60_000,
          limit: (context) =>
            context.switchToHttp().getRequest<Request>().user ? 100 : 600,
        },
      ],
    }),
    PrismaModule,
    MailModule,
    StorageModule,
    AntivirusModule,
    JobsModule,
    HealthModule,
    UsersModule,
    CatalogModule,
    AuthModule,
    AccountModule,
    UploadModule,
    ResourcesModule,
    SolutionsModule,
    VotingModule,
    CommentsModule,
    SavedModule,
    NotificationsModule,
    ModerationModule,
    ReportsModule,
  ],
  providers: [
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_PIPE, useClass: AppZodValidationPipe },
  ],
})
export class AppModule {}
