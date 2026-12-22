import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../shared/decorators/roles.decorator';
import { CatalogService } from './catalog.service';
import {
  CreateLecturerDto,
  UpdateLecturerDto,
} from './dto/create-lecturer.dto';
import { CreateSubjectDto } from './dto/create-subject.dto';
import { UpdateSubjectDto } from './dto/update-subject.dto';

@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Post('subjects')
  createSubject(@Body() dto: CreateSubjectDto) {
    return this.catalog.createSubject(dto);
  }

  @Patch('subjects/:id')
  updateSubject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubjectDto,
  ) {
    return this.catalog.updateSubject(id, dto);
  }

  @Post('lecturers')
  createLecturer(@Body() dto: CreateLecturerDto) {
    return this.catalog.createLecturer(dto);
  }

  @Patch('lecturers/:id')
  renameLecturer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLecturerDto,
  ) {
    return this.catalog.renameLecturer(id, dto.name);
  }
}
