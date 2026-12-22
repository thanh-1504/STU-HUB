import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Public } from '../../shared/decorators/public.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import {
  ListOwnSolutionsDto,
  ListSolutionsDto,
} from './dto/list-solutions.dto';
import {
  CreateSolutionDto,
  UpdateSolutionDto,
} from './dto/solution-content.dto';
import { CREATE_SOLUTION_LIMIT } from './solutions.constants';
import { SolutionsService } from './solutions.service';

@ApiBearerAuth()
@Controller()
export class SolutionsController {
  constructor(private readonly solutions: SolutionsService) {}

  @Public()
  @Get('resources/:id/solutions')
  list(
    @Param('id', ParseUUIDPipe) resourceId: string,
    @Query() query: ListSolutionsDto,
  ) {
    return this.solutions.listPublic(resourceId, query);
  }

  @Throttle(CREATE_SOLUTION_LIMIT)
  @Post('resources/:id/solutions')
  create(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) resourceId: string,
    @Body() dto: CreateSolutionDto,
  ) {
    return this.solutions.create(user, resourceId, dto);
  }

  @Get('me/solutions')
  listOwn(@CurrentUser() user: AuthUser, @Query() query: ListOwnSolutionsDto) {
    return this.solutions.listOwn(user, query);
  }

  @Public()
  @Get('solutions/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.solutions.publicDetail(id);
  }

  @Patch('solutions/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSolutionDto,
  ) {
    return this.solutions.update(user, id, dto);
  }

  @Delete('solutions/:id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.solutions.remove(user, id);
  }
}
