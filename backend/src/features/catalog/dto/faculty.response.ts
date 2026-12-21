export interface FacultyResponse {
  id: string;
  code: string;
  name: string;
  slug: string;
  isGeneral: boolean;
}

export function toFacultyResponse(row: FacultyResponse): FacultyResponse {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    slug: row.slug,
    isGeneral: row.isGeneral,
  };
}

export interface FacultyListItemResponse extends FacultyResponse {
  examCount: number;
}

export function toFacultyListItemResponse(
  row: FacultyResponse & { subjects: { _count: { resources: number } }[] },
): FacultyListItemResponse {
  return {
    ...toFacultyResponse(row),
    examCount: row.subjects.reduce(
      (sum, subject) => sum + subject._count.resources,
      0,
    ),
  };
}
