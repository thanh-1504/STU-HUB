import { Injectable, Logger } from '@nestjs/common';
import type { ResourceType } from '../../generated/prisma/enums';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { toPlainText, toSlug } from './catalog.helpers';
import { CatalogRepository } from './catalog.repository';
import type { CreateLecturerDto } from './dto/create-lecturer.dto';
import type { CreateSubjectDto } from './dto/create-subject.dto';
import {
  FacultyListItemResponse,
  FacultyResponse,
  toFacultyListItemResponse,
  toFacultyResponse,
} from './dto/faculty.response';
import { LecturerResponse, toLecturerResponse } from './dto/lecturer.response';
import type { ListSubjectsDto } from './dto/list-subjects.dto';
import {
  SubjectDetailResponse,
  SubjectResponse,
  toSubjectDetailResponse,
  toSubjectResponse,
} from './dto/subject.response';
import type {
  SubjectLecturerResponse,
  SubjectYearResponse,
} from './dto/subject-filter.response';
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
    const faculty = await this.findFacultyBySlugOrThrow(slug);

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

  async listLecturers(slug: string): Promise<LecturerResponse[]> {
    const faculty = await this.findFacultyBySlugOrThrow(slug);
    const rows = await this.repository.findLecturersByFaculty(faculty.id);
    return rows
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
      .map(toLecturerResponse);
  }

  /** For the `resources` feature: the subject's faculty, or null. */
  async findSubjectFaculty(id: string): Promise<string | null> {
    const row = await this.repository.findSubjectById(id);
    return row?.facultyId ?? null;
  }

  /** For the `resources` feature: the lecturer's faculty, or null. */
  async findLecturerFaculty(id: string): Promise<string | null> {
    const row = await this.repository.findLecturerById(id);
    return row?.facultyId ?? null;
  }

  async getSubject(id: string): Promise<SubjectDetailResponse> {
    const [subject, counts] = await Promise.all([
      this.repository.findSubjectDetail(id),
      this.repository.countPublicResourcesByType(id),
    ]);
    if (!subject) throw new AppException(ErrorCode.NOT_FOUND);
    return toSubjectDetailResponse(subject, counts);
  }

  /** Lecturers to filter by: only those with an approved resource, so no choice is empty. */
  async listSubjectLecturers(
    id: string,
    type?: ResourceType,
  ): Promise<SubjectLecturerResponse[]> {
    await this.findSubjectOrThrow(id);
    const rows = await this.repository.findPublicLecturers(id, type);
    return rows
      .map(({ _count, ...lecturer }) => ({
        id: lecturer.id,
        name: lecturer.name,
        count: _count.resources,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }

  async listSubjectYears(
    id: string,
    type?: ResourceType,
  ): Promise<SubjectYearResponse[]> {
    await this.findSubjectOrThrow(id);
    const rows = await this.repository.countPublicResourcesByYear(id, type);
    return rows.map((row) => ({
      year: row.academicYear,
      count: row._count._all,
    }));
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
    // A resource's lecturer must belong to its subject's faculty.
    const changesFaculty =
      dto.facultyId !== undefined && dto.facultyId !== current.facultyId;
    const updated = await this.repository.updateSubject(id, dto, {
      onlyIfUnused: changesCode,
      onlyIfNoLecturer: changesFaculty,
    });
    if (!updated) throw new AppException(ErrorCode.INVALID_STATE);
    this.logger.log(`subject updated subjectId=${id}`);
    return toSubjectResponse(await this.findSubjectOrThrow(id));
  }

  async createLecturer(dto: CreateLecturerDto): Promise<LecturerResponse> {
    await this.assertFacultyExists(dto.facultyId);
    await this.assertLecturerNameFree(dto.facultyId, dto.name);
    const row = await this.repository.createLecturer(dto);
    this.logger.log(`lecturer created lecturerId=${row.id}`);
    return toLecturerResponse(row);
  }

  async renameLecturer(id: string, name: string): Promise<LecturerResponse> {
    const current = await this.repository.findLecturerById(id);
    if (!current) throw new AppException(ErrorCode.NOT_FOUND);
    await this.assertLecturerNameFree(current.facultyId, name, id);
    const row = await this.repository.renameLecturer(id, name);
    this.logger.log(`lecturer renamed lecturerId=${id}`);
    return toLecturerResponse(row);
  }

  private async findFacultyBySlugOrThrow(slug: string) {
    const faculty = /^[a-z0-9-]+$/.test(slug)
      ? await this.repository.findFacultyBySlug(slug)
      : null;
    if (!faculty) throw new AppException(ErrorCode.NOT_FOUND);
    return faculty;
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

  /** Names compare without accents, case or extra spaces: "nguyen van a" = "Nguyễn Văn A". */
  private async assertLecturerNameFree(
    facultyId: string,
    name: string,
    exceptId?: string,
  ) {
    const lecturers = await this.repository.findLecturersByFaculty(facultyId);
    const slug = toSlug(name);
    if (lecturers.some((l) => l.id !== exceptId && toSlug(l.name) === slug)) {
      throw new AppException(ErrorCode.CONFLICT);
    }
  }
}
