/** `r2Key` is for signing links only. */
export const imageSelect = {
  id: true,
  r2Key: true,
  mimeType: true,
  position: true,
  scanStatus: true,
} as const;

const orderedImages = {
  select: imageSelect,
  orderBy: { position: 'asc' },
} as const;

export const scanTargetSelect = { images: orderedImages } as const;

export const publicSolutionSelect = {
  id: true,
  resourceId: true,
  source: true,
  contentMd: true,
  score: true,
  createdAt: true,
  author: { select: { displayName: true } },
  images: orderedImages,
} as const;

export const ownSolutionSelect = {
  id: true,
  resourceId: true,
  source: true,
  status: true,
  contentMd: true,
  score: true,
  removalReason: true,
  createdAt: true,
  resource: { select: { id: true, title: true } },
  images: orderedImages,
  // Read only: the reviews belong to moderation.
  reviews: {
    where: { decision: 'REJECTED' },
    orderBy: { decidedAt: 'desc' },
    take: 1,
    select: { reason: true },
  },
} as const;

export const solutionAccessSelect = {
  authorId: true,
  status: true,
  resource: { select: { status: true } },
  images: { select: { id: true, scanStatus: true } },
} as const;

export const moderationSolutionSelect = {
  id: true,
  source: true,
  status: true,
  contentMd: true,
  score: true,
  removalReason: true,
  removedAt: true,
  createdAt: true,
  updatedAt: true,
  resource: { select: { id: true, type: true, title: true, status: true } },
  author: { select: { id: true, displayName: true, isTrusted: true } },
  removedBy: { select: { id: true, displayName: true } },
  images: orderedImages,
} as const;

export const solutionPeopleSelect = {
  authorId: true,
  resourceId: true,
  resource: { select: { uploaderId: true } },
} as const;
