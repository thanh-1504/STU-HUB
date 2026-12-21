import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { SubjectKind } from '../../generated/prisma/enums';
import {
  facultyListSelect,
  facultySelect,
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

  createSubject(data: NewSubject, tx: Tx = this.prisma) {
    return tx.subject.create({ data, select: subjectSelect });
  }

  async updateSubject(
    id: string,
    data: SubjectChanges,
    { onlyIfUnused }: { onlyIfUnused: boolean },
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.subject.updateMany({
      where: { id, ...(onlyIfUnused && { resources: { none: {} } }) },
      data,
    });
    return count === 1;
  }
}
