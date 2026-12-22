import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { VoteDto } from './dto/vote.dto';
import { VotingService } from './voting.service';

@ApiBearerAuth()
@Controller()
export class VotingController {
  constructor(private readonly voting: VotingService) {}

  @Put('solutions/:id/vote')
  vote(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoteDto,
  ) {
    return this.voting.setVote(user, id, dto.value);
  }

  @Delete('solutions/:id/vote')
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.voting.setVote(user, id, null);
  }

  /** Public lists don't know the caller, so their votes come separately. */
  @Get('resources/:id/my-votes')
  listOwn(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) resourceId: string,
  ) {
    return this.voting.listOwn(user, resourceId);
  }
}
