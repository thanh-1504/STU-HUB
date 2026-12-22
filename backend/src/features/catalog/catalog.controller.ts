import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Public } from '../../shared/decorators/public.decorator';
import { CatalogService } from './catalog.service';
import { ListSubjectsDto } from './dto/list-subjects.dto';
import { SubjectFilterDto } from './dto/subject-filter.dto';

@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('faculties')
  listFaculties() {
    return this.catalog.listFaculties();
  }

  @Get('faculties/:slug/subjects')
  listSubjects(@Param('slug') slug: string, @Query() query: ListSubjectsDto) {
    return this.catalog.listSubjects(slug, query);
  }

  @Get('faculties/:slug/lecturers')
  listLecturers(@Param('slug') slug: string) {
    return this.catalog.listLecturers(slug);
  }

  @Get('subjects/:id')
  getSubject(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.getSubject(id);
  }

  @Get('subjects/:id/lecturers')
  listSubjectLecturers(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() { type }: SubjectFilterDto,
  ) {
    return this.catalog.listSubjectLecturers(id, type);
  }

  @Get('subjects/:id/years')
  listSubjectYears(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() { type }: SubjectFilterDto,
  ) {
    return this.catalog.listSubjectYears(id, type);
  }
}
