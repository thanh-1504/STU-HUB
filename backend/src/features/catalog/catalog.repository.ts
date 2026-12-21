import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { facultySelect } from './catalog.selects';

@Injectable()
export class CatalogRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllFaculties(tx: Tx = this.prisma) {
    // The shared CHUNG faculty comes last.
    return tx.faculty.findMany({
      select: facultySelect,
      orderBy: [{ isGeneral: 'asc' }, { name: 'asc' }],
    });
  }

  findFacultyById(id: string, tx: Tx = this.prisma) {
    return tx.faculty.findUnique({ where: { id }, select: facultySelect });
  }
}
