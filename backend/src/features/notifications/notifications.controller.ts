import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { ListNotificationsDto, ReadAllDto } from './dto/notification.dto';
import { NotificationsService } from './notifications.service';

@ApiBearerAuth()
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListNotificationsDto) {
    return this.notifications.list(user, query);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user);
  }

  @HttpCode(200)
  @Post('read-all')
  readAll(@CurrentUser() user: AuthUser, @Body() dto: ReadAllDto) {
    return this.notifications.readAll(user, new Date(dto.before));
  }
}
