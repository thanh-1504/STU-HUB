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
