import type {
  ResourceType,
  SubjectKind,
} from '../../../generated/prisma/enums';
import { FacultyResponse, toFacultyResponse } from './faculty.response';

interface SubjectFields {
  id: string;
  code: string;
  name: string;
  slug: string;
  kind: SubjectKind;
}

export interface SubjectResponse extends SubjectFields {
  facultyId: string;
  examCount: number;
}

export interface SubjectDetailResponse extends SubjectFields {
  faculty: FacultyResponse;
  counts: { exam: number; document: number; lab: number };
}

export function toSubjectResponse(
  row: SubjectFields & { facultyId: string; _count: { resources: number } },
): SubjectResponse {
  return {
    id: row.id,
    facultyId: row.facultyId,
    code: row.code,
    name: row.name,
    slug: row.slug,
    kind: row.kind,
    examCount: row._count.resources,
  };
}

export function toSubjectDetailResponse(
  row: SubjectFields & { faculty: FacultyResponse },
  counts: { type: ResourceType; _count: { _all: number } }[],
): SubjectDetailResponse {
  const countOf = (type: ResourceType) =>
    counts.find((count) => count.type === type)?._count._all ?? 0;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    slug: row.slug,
    kind: row.kind,
    faculty: toFacultyResponse(row.faculty),
    counts: {
      exam: countOf('EXAM'),
      document: countOf('DOCUMENT'),
      lab: countOf('LAB'),
    },
  };
}
