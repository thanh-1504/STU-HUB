import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { ResourceType, SubjectKind } from '../../generated/prisma/enums';
import {
  facultyListSelect,
  facultySelect,
  lecturerSelect,
  subjectDetailSelect,
  subjectSelect,
} from './catalog.selects';
import type { NewSubject, SubjectChanges } from './catalog.types';

@Injectable()
export class CatalogRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllFaculties(tx: Tx = this.prisma) {
    return tx.faculty.findMany({
      select: facultyListSelect,
      orderBy: [{ isGeneral: 'asc' }, { name: 'asc' }],
    });
  }

  findFacultyById(id: string, tx: Tx = this.prisma) {
    return tx.faculty.findUnique({ where: { id }, select: facultySelect });
  }

  findFacultyBySlug(slug: string, tx: Tx = this.prisma) {
    return tx.faculty.findUnique({ where: { slug }, select: facultySelect });
  }

  findSubjectsForFaculty(
    facultyId: string,
    kind?: SubjectKind,
    tx: Tx = this.prisma,
  ) {
    return tx.subject.findMany({
      where: { kind, OR: [{ facultyId }, { faculty: { isGeneral: true } }] },
      select: subjectSelect,
    });
  }

  findSubjectNames(facultyId: string, tx: Tx = this.prisma) {
    return tx.subject.findMany({
      where: { facultyId },
      select: { id: true, name: true },
    });
  }

  findSubjectById(id: string, tx: Tx = this.prisma) {
    return tx.subject.findUnique({ where: { id }, select: subjectSelect });
  }

  findSubjectDetail(id: string, tx: Tx = this.prisma) {
    return tx.subject.findUnique({
      where: { id },
      select: subjectDetailSelect,
    });
  }

  countPublicResourcesByType(subjectId: string, tx: Tx = this.prisma) {
    return tx.resource.groupBy({
      by: ['type'],
      where: { subjectId, status: 'APPROVED' },
      _count: { _all: true },
    });
  }

  /** Lecturers with an approved resource of this subject, with how many they have. */
  findPublicLecturers(
    subjectId: string,
    type?: ResourceType,
    tx: Tx = this.prisma,
  ) {
    const resources = { subjectId, type, status: 'APPROVED' } as const;
    return tx.lecturer.findMany({
      where: { resources: { some: resources } },
      select: {
        id: true,
        name: true,
        _count: { select: { resources: { where: resources } } },
      },
    });
  }

  countPublicResourcesByYear(
    subjectId: string,
    type?: ResourceType,
    tx: Tx = this.prisma,
  ) {
    return tx.resource.groupBy({
      by: ['academicYear'],
      where: { subjectId, type, status: 'APPROVED' },
      _count: { _all: true },
      orderBy: { academicYear: 'desc' },
    });
  }

  findLecturersByFaculty(facultyId: string, tx: Tx = this.prisma) {
    return tx.lecturer.findMany({
      where: { facultyId },
      select: lecturerSelect,
    });
  }

  findLecturerById(id: string, tx: Tx = this.prisma) {
    return tx.lecturer.findUnique({ where: { id }, select: lecturerSelect });
  }

  createLecturer(
    data: { facultyId: string; name: string },
    tx: Tx = this.prisma,
  ) {
    return tx.lecturer.create({ data, select: lecturerSelect });
  }

  renameLecturer(id: string, name: string, tx: Tx = this.prisma) {
    return tx.lecturer.update({
      where: { id },
      data: { name },
      select: lecturerSelect,
    });
  }

  createSubject(data: NewSubject, tx: Tx = this.prisma) {
    return tx.subject.create({ data, select: subjectSelect });
  }

  /** Updates only while no resource of the subject breaks the given conditions. */
  async updateSubject(
    id: string,
    data: SubjectChanges,
    {
      onlyIfUnused,
      onlyIfNoLecturer,
    }: { onlyIfUnused: boolean; onlyIfNoLecturer: boolean },
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.subject.updateMany({
      where: {
        id,
        AND: [
          onlyIfUnused ? { resources: { none: {} } } : {},
          onlyIfNoLecturer
            ? { resources: { none: { lecturerId: { not: null } } } }
            : {},
        ],
      },
      data,
    });
    return count === 1;
  }
}
