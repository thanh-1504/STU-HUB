import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Roles } from '../../shared/decorators/roles.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { ApproveSolutionDto } from './dto/approve-solution.dto';
import { DecisionReasonDto } from './dto/decision-reason.dto';
import { SolutionModerationService } from './solution-moderation.service';

@ApiBearerAuth()
@Roles('MODERATOR', 'ADMIN')
@Controller('mod/solutions')
export class ModSolutionsController {
  constructor(private readonly moderation: SolutionModerationService) {}

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.moderation.detail(id);
  }

  @HttpCode(200)
  @Post(':id/approve')
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveSolutionDto,
  ) {
    return this.moderation.approve(user, id, new Date(dto.updatedAt));
  }

  @HttpCode(200)
  @Post(':id/reject')
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionReasonDto,
  ) {
    return this.moderation.reject(user, id, dto.reason);
  }

  @HttpCode(200)
  @Post(':id/remove')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionReasonDto,
  ) {
    return this.moderation.remove(user, id, dto.reason);
  }
}
