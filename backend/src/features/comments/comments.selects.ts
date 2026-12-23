import type { Prisma } from '../../generated/prisma/client';

const replySelect = {
  id: true,
  body: true,
  deletedAt: true,
  createdAt: true,
  author: { select: { id: true, displayName: true } },
} as const;

export const commentSelect = {
  ...replySelect,
  solutionId: true,
  replies: {
    select: replySelect,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.CommentSelect;

export const parentSelect = {
  authorId: true,
  resourceId: true,
  solutionId: true,
  parentId: true,
  deletedAt: true,
  _count: { select: { replies: true } },
} as const;

export const commentAccessSelect = {
  authorId: true,
  resource: { select: { status: true } },
  solution: { select: { status: true } },
} as const;
