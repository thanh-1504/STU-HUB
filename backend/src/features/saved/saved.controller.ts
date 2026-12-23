import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { ListSavedDto } from './dto/list-saved.dto';
import { SavedService } from './saved.service';

@ApiBearerAuth()
@Controller()
export class SavedController {
  constructor(private readonly saved: SavedService) {}

  @Put('resources/:id/save')
  save(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.saved.save(user, id);
  }

  @Delete('resources/:id/save')
  unsave(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.saved.unsave(user, id);
  }

  @Get('me/saved')
  list(@CurrentUser() user: AuthUser, @Query() query: ListSavedDto) {
    return this.saved.list(user, query);
  }

  /** Public lists don't know the caller, so their save buttons need the ids. */
  @Get('me/saved/ids')
  listIds(@CurrentUser() user: AuthUser) {
    return this.saved.listIds(user);
  }
}
