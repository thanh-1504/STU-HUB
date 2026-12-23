export const ownResourceSelect = {
  id: true,
  type: true,
  title: true,
  description: true,
  academicYear: true,
  semester: true,
  examTerm: true,
  status: true,
  removalReason: true,
  createdAt: true,
  subject: { select: { id: true, code: true, name: true } },
  lecturer: { select: { id: true, name: true } },
  files: {
    select: {
      id: true,
      originalName: true,
      fileKind: true,
      sizeBytes: true,
      pageCount: true,
      scanStatus: true,
    },
    // File ids are made in upload order (see ResourcesService.create).
    orderBy: { id: 'asc' },
  },
  // Read only: the reviews belong to moderation.
  reviews: {
    where: { decision: 'REJECTED' },
    orderBy: { decidedAt: 'desc' },
    take: 1,
    select: { reason: true },
  },
} as const;

export const accessStateSelect = {
  uploaderId: true,
  status: true,
  type: true,
  subjectId: true,
  examTerm: true,
  lecturerId: true,
} as const;

export const duplicateSelect = {
  dedupeKey: true,
  scanStatus: true,
  resource: { select: { id: true, status: true } },
} as const;

/** Everything a moderator sees; never r2Key, sha256 or dedupeKey. */
export const moderationResourceSelect = {
  id: true,
  type: true,
  title: true,
  description: true,
  academicYear: true,
  semester: true,
  examTerm: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  approvedAt: true,
  removalReason: true,
  removedAt: true,
  subject: { select: { id: true, code: true, name: true } },
  lecturer: { select: { id: true, name: true } },
  uploader: { select: { id: true, displayName: true, isTrusted: true } },
  removedBy: { select: { id: true, displayName: true } },
  files: {
    select: {
      id: true,
      originalName: true,
      fileKind: true,
      mimeType: true,
      sizeBytes: true,
      pageCount: true,
      scanStatus: true,
    },
    orderBy: { id: 'asc' },
  },
} as const;

export const moderationStateSelect = {
  status: true,
  uploaderId: true,
  files: { select: { scanStatus: true } },
} as const;

export const fileLinkSelect = {
  r2Key: true,
  originalName: true,
  mimeType: true,
  fileKind: true,
  scanStatus: true,
  resource: { select: { status: true, uploaderId: true } },
} as const;

export const scanTargetSelect = {
  id: true,
  status: true,
  files: {
    select: {
      id: true,
      r2Key: true,
      scanStatus: true,
      sha256: true,
      dedupeKey: true,
    },
    orderBy: { id: 'asc' },
  },
} as const;

/** What everyone may see: no email, uploader id, r2Key, sha256 or dedupeKey. */
const publicSelect = {
  id: true,
  type: true,
  title: true,
  academicYear: true,
  semester: true,
  examTerm: true,
  ratingAvg: true,
  ratingCount: true,
  viewCount: true,
  downloadCount: true,
  // Read only, one is enough: solutions belong to their own feature.
  solutions: {
    where: { status: 'APPROVED' },
    select: { id: true },
    take: 1,
  },
  createdAt: true,
  subject: {
    select: {
      id: true,
      code: true,
      name: true,
      faculty: { select: { code: true, name: true, slug: true } },
    },
  },
  lecturer: { select: { id: true, name: true } },
  uploader: { select: { displayName: true } },
} as const;

export const publicListSelect = {
  ...publicSelect,
  files: {
    select: { fileKind: true, pageCount: true },
    orderBy: { id: 'asc' },
    take: 1,
  },
  _count: { select: { files: true } },
} as const;

export const publicDetailSelect = {
  ...publicSelect,
  description: true,
  approvedAt: true,
  files: {
    select: {
      id: true,
      originalName: true,
      fileKind: true,
      sizeBytes: true,
      pageCount: true,
    },
    orderBy: { id: 'asc' },
  },
} as const;
