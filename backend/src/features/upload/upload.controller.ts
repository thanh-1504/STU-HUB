import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { CreateUploadsDto } from './dto/create-uploads.dto';
import { UPLOAD_LIMIT } from './upload.constants';
import { UploadService } from './upload.service';

@ApiBearerAuth()
@Controller('uploads')
export class UploadController {
  constructor(private readonly upload: UploadService) {}

  @Throttle(UPLOAD_LIMIT)
  @Post()
  createUploads(@CurrentUser() user: AuthUser, @Body() dto: CreateUploadsDto) {
    return this.upload.createUploadLinks(user.id, dto);
  }
}
