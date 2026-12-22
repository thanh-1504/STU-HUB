import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Public } from '../../shared/decorators/public.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { CREATE_COMMENT_LIMIT } from './comments.constants';
import { CommentsService } from './comments.service';
import { CreateCommentDto, ListCommentsDto } from './dto/comment.dto';

@ApiBearerAuth()
@Controller()
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Public()
  @Get('resources/:id/comments')
  list(
    @Param('id', ParseUUIDPipe) resourceId: string,
    @Query() query: ListCommentsDto,
  ) {
    return this.comments.list(resourceId, query);
  }

  @Throttle(CREATE_COMMENT_LIMIT)
  @Post('resources/:id/comments')
  create(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) resourceId: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.comments.create(user, resourceId, dto);
  }

  @Delete('comments/:id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.comments.remove(user, id);
  }
}
