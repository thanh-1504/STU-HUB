import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { OptionalUser } from '../../shared/decorators/optional-user.decorator';
import { Public } from '../../shared/decorators/public.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { CreateResourceDto } from './dto/create-resource.dto';
import { ListOwnResourcesDto } from './dto/list-own-resources.dto';
import { ListResourcesDto } from './dto/list-resources.dto';
import { UpdateResourceDto } from './dto/update-resource.dto';
import { PublicResourcesService } from './public-resources.service';
import { SUBMIT_LIMIT } from './resources.constants';
import { ResourcesService } from './resources.service';

@ApiBearerAuth()
@Controller()
export class ResourcesController {
  constructor(
    private readonly resources: ResourcesService,
    private readonly publicResources: PublicResourcesService,
  ) {}

  @Public()
  @Get('resources')
  list(@Query() query: ListResourcesDto) {
    return this.publicResources.list(query);
  }

  @Public()
  @Get('resources/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.publicResources.detail(id);
  }

  @Public()
  @Get('resources/:id/related')
  related(@Param('id', ParseUUIDPipe) id: string) {
    return this.publicResources.listRelated(id);
  }

  /** Apart from `detail`, because clients fetch that again and again. */
  @Public()
  @HttpCode(200)
  @Post('resources/:id/view')
  view(
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent = '',
  ) {
    return this.publicResources.recordView(id, { ip, userAgent });
  }

  @Throttle(SUBMIT_LIMIT)
  @Post('resources')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateResourceDto) {
    return this.resources.create(user, dto);
  }

  @Get('me/uploads')
  listOwn(@CurrentUser() user: AuthUser, @Query() query: ListOwnResourcesDto) {
    return this.resources.listOwn(user, query);
  }

  @Patch('resources/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateResourceDto,
  ) {
    return this.resources.update(user, id, dto);
  }

  @Delete('resources/:id')
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.resources.withdraw(user, id);
  }

  /** Opens a PDF or image in the browser. */
  @Public()
  @Get('resources/:id/files/:fileId/preview')
  preview(
    @OptionalUser() user: AuthUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.resources.fileLink(user, id, fileId, 'inline');
  }

  @Get('resources/:id/files/:fileId/download')
  download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.resources.download(user, id, fileId);
  }
}
