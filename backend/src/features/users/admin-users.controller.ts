import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Roles } from '../../shared/decorators/roles.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { AccountService } from './account.service';
import { ListUsersDto, UpdateUserDto } from './dto/account.dto';

@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly accounts: AccountService) {}

  @Get()
  list(@Query() query: ListUsersDto) {
    return this.accounts.list(query);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.accounts.update(user, id, dto);
  }
}
