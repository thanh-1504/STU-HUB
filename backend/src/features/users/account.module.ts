import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccountRepository } from './account.repository';
import { AccountService } from './account.service';
import { AdminUsersController } from './admin-users.controller';

/** Apart from UsersModule, which `auth` imports: this one needs `auth` in turn. */
@Module({
  imports: [AuthModule],
  controllers: [AdminUsersController],
  providers: [AccountService, AccountRepository],
})
export class AccountModule {}
