import type {
  ExamTerm,
  FileKind,
  ResourceType,
} from '../../../generated/prisma/enums';

interface PublicResourceFields {
  id: string;
  type: ResourceType;
  title: string;
  academicYear: number;
  semester: number | null;
  examTerm: ExamTerm | null;
  subject: { id: string; code: string; name: string };
  faculty: { code: string; name: string; slug: string };
  lecturer: { id: string; name: string } | null;
  /** Null once the uploader deleted their account. */
  uploader: { displayName: string } | null;
  ratingAvg: number;
  ratingCount: number;
  viewCount: number;
  /** People, not clicks. */
  downloadCount: number;
  /** At least one approved solution, community or AI. */
  hasSolution: boolean;
  createdAt: string;
}

/** One card in a list. */
export interface PublicResourceResponse extends PublicResourceFields {
  /** Kind and pages of the first file. */
  fileKind: FileKind | null;
  pageCount: number | null;
  fileCount: number;
}

export interface PublicFileResponse {
  id: string;
  originalName: string;
  fileKind: FileKind;
  sizeBytes: number;
  pageCount: number | null;
}

export interface PublicResourceDetailResponse extends PublicResourceFields {
  description: string | null;
  files: PublicFileResponse[];
  approvedAt: string | null;
}

interface PublicResourceRow extends Omit<
  PublicResourceFields,
  'subject' | 'faculty' | 'ratingAvg' | 'hasSolution' | 'createdAt'
> {
  subject: PublicResourceFields['subject'] & {
    faculty: PublicResourceFields['faculty'];
  };
  ratingAvg: { toNumber(): number };
  solutions: { id: string }[];
  createdAt: Date;
}

interface PublicListRow extends PublicResourceRow {
  files: { fileKind: FileKind; pageCount: number | null }[];
  _count: { files: number };
}

interface PublicDetailRow extends PublicResourceRow {
  description: string | null;
  files: (Omit<PublicFileResponse, 'sizeBytes'> & { sizeBytes: bigint })[];
  approvedAt: Date | null;
}

function toPublicFields(row: PublicResourceRow): PublicResourceFields {
  const { subject, lecturer, uploader } = row;
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    academicYear: row.academicYear,
    semester: row.semester,
    examTerm: row.examTerm,
    subject: { id: subject.id, code: subject.code, name: subject.name },
    faculty: {
      code: subject.faculty.code,
      name: subject.faculty.name,
      slug: subject.faculty.slug,
    },
    lecturer: lecturer && { id: lecturer.id, name: lecturer.name },
    uploader: uploader && { displayName: uploader.displayName },
    ratingAvg: row.ratingAvg.toNumber(),
    ratingCount: row.ratingCount,
    viewCount: row.viewCount,
    downloadCount: row.downloadCount,
    hasSolution: row.solutions.length > 0,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toPublicResourceResponse(
  row: PublicListRow,
): PublicResourceResponse {
  return {
    ...toPublicFields(row),
    fileKind: row.files[0]?.fileKind ?? null,
    pageCount: row.files[0]?.pageCount ?? null,
    fileCount: row._count.files,
  };
}

export function toPublicResourceDetailResponse(
  row: PublicDetailRow,
): PublicResourceDetailResponse {
  return {
    ...toPublicFields(row),
    description: row.description,
    files: row.files.map((file) => ({
      id: file.id,
      originalName: file.originalName,
      fileKind: file.fileKind,
      sizeBytes: Number(file.sizeBytes),
      pageCount: file.pageCount,
    })),
    approvedAt: row.approvedAt?.toISOString() ?? null,
  };
}
