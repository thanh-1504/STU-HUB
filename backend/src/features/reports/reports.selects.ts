const person = { select: { id: true, displayName: true } } as const;

/** The reporter is left out on purpose: the reader may be the author of the reported item. */
export const reportSelect = {
  id: true,
  reason: true,
  details: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
  resolvedBy: person,
  resource: {
    select: {
      id: true,
      type: true,
      title: true,
      status: true,
      uploader: person,
    },
  },
  solution: {
    select: {
      id: true,
      source: true,
      status: true,
      contentMd: true,
      author: person,
      resource: { select: { id: true, title: true } },
    },
  },
  comment: {
    select: {
      id: true,
      body: true,
      deletedAt: true,
      solutionId: true,
      author: person,
      resource: { select: { id: true, title: true } },
    },
  },
} as const;

export const reportStateSelect = {
  status: true,
  resource: { select: { id: true, uploaderId: true } },
  solution: { select: { id: true, authorId: true } },
  comment: { select: { id: true, authorId: true } },
} as const;
