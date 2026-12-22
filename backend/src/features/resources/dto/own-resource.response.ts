import type {
  ExamTerm,
  FileKind,
  ResourceStatus,
  ResourceType,
  ScanStatus,
} from '../../../generated/prisma/enums';

export interface OwnResourceFileResponse {
  id: string;
  originalName: string;
  fileKind: FileKind;
  sizeBytes: number;
  pageCount: number | null;
  scanStatus: ScanStatus;
}

export interface OwnResourceResponse {
  id: string;
  type: ResourceType;
  title: string;
  description: string | null;
  academicYear: number;
  semester: number | null;
  examTerm: ExamTerm | null;
  status: ResourceStatus;
  rejectionReason: string | null;
  /** Set when a moderator removed the resource. */
  removalReason: string | null;
  subject: { id: string; code: string; name: string };
  lecturer: { id: string; name: string } | null;
  files: OwnResourceFileResponse[];
  createdAt: string;
}

interface OwnResourceRow extends Omit<
  OwnResourceResponse,
  'files' | 'createdAt' | 'rejectionReason'
> {
  createdAt: Date;
  files: (Omit<OwnResourceFileResponse, 'sizeBytes'> & { sizeBytes: bigint })[];
  reviews: { reason: string | null }[];
}

/** Never returns r2Key, sha256 or dedupeKey. */
export function toOwnResourceResponse(
  row: OwnResourceRow,
): OwnResourceResponse {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    academicYear: row.academicYear,
    semester: row.semester,
    examTerm: row.examTerm,
    status: row.status,
    rejectionReason: row.reviews[0]?.reason ?? null,
    removalReason: row.removalReason,
    subject: {
      id: row.subject.id,
      code: row.subject.code,
      name: row.subject.name,
    },
    lecturer: row.lecturer && { id: row.lecturer.id, name: row.lecturer.name },
    files: row.files.map((file) => ({
      id: file.id,
      originalName: file.originalName,
      fileKind: file.fileKind,
      sizeBytes: Number(file.sizeBytes),
      pageCount: file.pageCount,
      scanStatus: file.scanStatus,
    })),
    createdAt: row.createdAt.toISOString(),
  };
}
