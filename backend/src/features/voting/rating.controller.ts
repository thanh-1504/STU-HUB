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
import { RatingDto } from './dto/rating.dto';
import { RatingService } from './rating.service';

@ApiBearerAuth()
@Controller('resources/:id')
export class RatingController {
  constructor(private readonly ratings: RatingService) {}

  @Put('rating')
  rate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RatingDto,
  ) {
    return this.ratings.setRating(user, id, dto.stars);
  }

  @Delete('rating')
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ratings.setRating(user, id, null);
  }

  /** Public pages don't know the caller, so their stars come separately. */
  @Get('my-rating')
  findOwn(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ratings.findOwn(user, id);
  }
}
