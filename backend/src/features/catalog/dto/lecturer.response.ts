export interface LecturerResponse {
  id: string;
  facultyId: string;
  name: string;
}

export function toLecturerResponse(row: LecturerResponse): LecturerResponse {
  return { id: row.id, facultyId: row.facultyId, name: row.name };
}
