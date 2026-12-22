import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Roles } from '../../shared/decorators/roles.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { ApproveResourceDto } from './dto/approve-resource.dto';
import { DecisionReasonDto } from './dto/decision-reason.dto';
import { ListQueueDto } from './dto/list-queue.dto';
import { ModerationService } from './moderation.service';

@ApiBearerAuth()
@Roles('MODERATOR', 'ADMIN')
@Controller('mod')
export class ModResourcesController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('queue')
  queue(@Query() query: ListQueueDto) {
    return this.moderation.queue(query);
  }

  @Get('resources/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.moderation.resourceDetail(id);
  }

  @HttpCode(200)
  @Post('resources/:id/approve')
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveResourceDto,
  ) {
    return this.moderation.approveResource(user, id, new Date(dto.updatedAt));
  }

  @HttpCode(200)
  @Post('resources/:id/reject')
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionReasonDto,
  ) {
    return this.moderation.rejectResource(user, id, dto.reason);
  }

  @HttpCode(200)
  @Post('resources/:id/remove')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionReasonDto,
  ) {
    return this.moderation.removeResource(user, id, dto.reason);
  }
}
