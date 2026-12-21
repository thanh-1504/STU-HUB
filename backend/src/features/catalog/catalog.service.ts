import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { toPlainText, toSlug } from './catalog.helpers';
import { CatalogRepository } from './catalog.repository';
import type { CreateSubjectDto } from './dto/create-subject.dto';
import {
  FacultyListItemResponse,
  FacultyResponse,
  toFacultyListItemResponse,
  toFacultyResponse,
} from './dto/faculty.response';
import type { ListSubjectsDto } from './dto/list-subjects.dto';
import {
  SubjectDetailResponse,
  SubjectResponse,
  toSubjectDetailResponse,
  toSubjectResponse,
} from './dto/subject.response';
import type { UpdateSubjectDto } from './dto/update-subject.dto';

@Injectable()
export class CatalogService {
  private readonly logger = new Logger(CatalogService.name);

  constructor(private readonly repository: CatalogRepository) {}

  async listFaculties(): Promise<FacultyListItemResponse[]> {
    const rows = await this.repository.findAllFaculties();
    return rows.map(toFacultyListItemResponse);
  }

  async findSelectableFaculty(id: string): Promise<FacultyResponse | null> {
    const row = await this.repository.findFacultyById(id);
    return row && !row.isGeneral ? toFacultyResponse(row) : null;
  }

  async listSubjects(
    slug: string,
    { q, kind }: ListSubjectsDto,
  ): Promise<SubjectResponse[]> {
    const faculty = /^[a-z0-9-]+$/.test(slug)
      ? await this.repository.findFacultyBySlug(slug)
      : null;
    if (!faculty) throw new AppException(ErrorCode.NOT_FOUND);

    const rows = await this.repository.findSubjectsForFaculty(faculty.id, kind);
    const search = toPlainText(q ?? '');
    const sharedLast = (row: { facultyId: string }) =>
      Number(row.facultyId !== faculty.id);
    return rows
      .filter(
        (row) =>
          toPlainText(row.name).includes(search) ||
          toPlainText(row.code).includes(search),
      )
      .sort(
        (a, b) =>
          sharedLast(a) - sharedLast(b) || a.name.localeCompare(b.name, 'vi'),
      )
      .map(toSubjectResponse);
  }

  async getSubject(id: string): Promise<SubjectDetailResponse> {
    const [subject, counts] = await Promise.all([
      this.repository.findSubjectDetail(id),
      this.repository.countPublicResourcesByType(id),
    ]);
    if (!subject) throw new AppException(ErrorCode.NOT_FOUND);
    return toSubjectDetailResponse(subject, counts);
  }

  async createSubject(dto: CreateSubjectDto): Promise<SubjectResponse> {
    await this.assertFacultyExists(dto.facultyId);
    await this.assertNameFree(dto.facultyId, dto.name);
    const row = await this.repository.createSubject({
      facultyId: dto.facultyId,
      code: dto.code,
      name: dto.name,
      kind: dto.kind,
      slug: toSlug(dto.name),
    });
    this.logger.log(`subject created subjectId=${row.id}`);
    return toSubjectResponse(row);
  }

  async updateSubject(
    id: string,
    dto: UpdateSubjectDto,
  ): Promise<SubjectResponse> {
    const current = await this.findSubjectOrThrow(id);
    if (dto.facultyId) await this.assertFacultyExists(dto.facultyId);
    if (dto.facultyId || dto.name) {
      await this.assertNameFree(
        dto.facultyId ?? current.facultyId,
        dto.name ?? current.name,
        id,
      );
    }

    const changesCode = dto.code !== undefined && dto.code !== current.code;
    const updated = await this.repository.updateSubject(id, dto, {
      onlyIfUnused: changesCode,
    });
    if (!updated) throw new AppException(ErrorCode.INVALID_STATE);
    this.logger.log(`subject updated subjectId=${id}`);
    return toSubjectResponse(await this.findSubjectOrThrow(id));
  }

  private async findSubjectOrThrow(id: string) {
    const row = await this.repository.findSubjectById(id);
    if (!row) throw new AppException(ErrorCode.NOT_FOUND);
    return row;
  }

  private async assertFacultyExists(id: string) {
    if (await this.repository.findFacultyById(id)) return;
    throw new AppException(ErrorCode.VALIDATION_FAILED, [
      { field: 'facultyId', issue: 'not_found' },
    ]);
  }

  private async assertNameFree(
    facultyId: string,
    name: string,
    exceptId?: string,
  ) {
    const subjects = await this.repository.findSubjectNames(facultyId);
    const slug = toSlug(name);
    if (subjects.some((s) => s.id !== exceptId && toSlug(s.name) === slug)) {
      throw new AppException(ErrorCode.CONFLICT);
    }
  }
}
