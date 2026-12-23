import type {
  ExamTerm,
  FileKind,
  ResourceType,
} from '../../generated/prisma/enums';

export interface NewResource {
  id: string;
  type: ResourceType;
  subjectId: string;
  uploaderId: string;
  title: string;
  description: string | null;
  academicYear: number;
  semester: number | null;
  examTerm: ExamTerm | null;
  lecturerId: string | null;
}

export interface NewResourceFile {
  id: string;
  r2Key: string;
  originalName: string;
  mimeType: string;
  fileKind: FileKind;
  sizeBytes: bigint;
  sha256: string;
  dedupeKey: string;
}

export interface ResourceChanges {
  subjectId?: string;
  title?: string;
  description?: string | null;
  academicYear?: number;
  semester?: number | null;
  examTerm?: ExamTerm | null;
  lecturerId?: string | null;
}

/** The details checked against the catalog, on create and after an edit. */
export interface ResourceDetails {
  type: ResourceType;
  subjectId: string;
  examTerm?: ExamTerm | null;
  lecturerId?: string | null;
}

export type PublicSort = '-createdAt' | '-ratingAvg';

/** Filters of the public list; all given ones must match. */
export interface PublicFilters {
  subjectId?: string;
  lecturerId?: string;
  faculty?: string;
  type?: ResourceType;
  examTerm?: ExamTerm;
  year?: number;
  semester?: number;
  hasSolution?: boolean;
  q?: string;
}

/** Tells guests apart when counting views. Never stored or logged. */
export interface Viewer {
  ip: string;
  userAgent: string;
}
