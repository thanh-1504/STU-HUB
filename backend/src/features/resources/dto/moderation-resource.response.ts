import type {
  ExamTerm,
  FileKind,
  ResourceStatus,
  ResourceType,
  ScanStatus,
} from '../../../generated/prisma/enums';

export interface ModerationFileResponse {
  id: string;
  originalName: string;
  fileKind: FileKind;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  scanStatus: ScanStatus;
}

/** A resource as moderators see it, without its reviews (those belong to moderation). */
export interface ModerationResourceResponse {
  id: string;
  type: ResourceType;
  title: string;
  description: string | null;
  academicYear: number;
  semester: number | null;
  examTerm: ExamTerm | null;
  status: ResourceStatus;
  subject: { id: string; code: string; name: string };
  lecturer: { id: string; name: string } | null;
  uploader: { id: string; displayName: string; isTrusted: boolean } | null;
  files: ModerationFileResponse[];
  removal: {
    reason: string;
    removedAt: string;
    removedBy: { id: string; displayName: string } | null;
  } | null;
  createdAt: string;
  /** Sent back with the approval, which fails if the resource was edited since. */
  updatedAt: string;
  approvedAt: string | null;
}

interface ModerationResourceRow extends Omit<
  ModerationResourceResponse,
  'files' | 'removal' | 'createdAt' | 'updatedAt' | 'approvedAt'
> {
  files: (Omit<ModerationFileResponse, 'sizeBytes'> & { sizeBytes: bigint })[];
  removalReason: string | null;
  removedAt: Date | null;
  removedBy: { id: string; displayName: string } | null;
  createdAt: Date;
  updatedAt: Date;
  approvedAt: Date | null;
}

/** Never returns r2Key, sha256, dedupeKey or emails. */
export function toModerationResourceResponse(
  row: ModerationResourceRow,
): ModerationResourceResponse {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    academicYear: row.academicYear,
    semester: row.semester,
    examTerm: row.examTerm,
    status: row.status,
    subject: {
      id: row.subject.id,
      code: row.subject.code,
      name: row.subject.name,
    },
    lecturer: row.lecturer && { id: row.lecturer.id, name: row.lecturer.name },
    uploader: row.uploader && {
      id: row.uploader.id,
      displayName: row.uploader.displayName,
      isTrusted: row.uploader.isTrusted,
    },
    files: row.files.map((file) => ({
      id: file.id,
      originalName: file.originalName,
      fileKind: file.fileKind,
      mimeType: file.mimeType,
      sizeBytes: Number(file.sizeBytes),
      pageCount: file.pageCount,
      scanStatus: file.scanStatus,
    })),
    removal:
      row.removalReason !== null && row.removedAt !== null
        ? {
            reason: row.removalReason,
            removedAt: row.removedAt.toISOString(),
            removedBy: row.removedBy && {
              id: row.removedBy.id,
              displayName: row.removedBy.displayName,
            },
          }
        : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    approvedAt: row.approvedAt?.toISOString() ?? null,
  };
}
