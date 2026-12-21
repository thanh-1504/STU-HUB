import { Injectable } from '@nestjs/common';
import { CatalogRepository } from './catalog.repository';
import { FacultyResponse, toFacultyResponse } from './dto/faculty.response';

@Injectable()
export class CatalogService {
  constructor(private readonly repository: CatalogRepository) {}

  async listFaculties(): Promise<FacultyResponse[]> {
    const rows = await this.repository.findAllFaculties();
    return rows.map(toFacultyResponse);
  }

  async findSelectableFaculty(id: string): Promise<FacultyResponse | null> {
    const row = await this.repository.findFacultyById(id);
    return row && !row.isGeneral ? toFacultyResponse(row) : null;
  }
}
