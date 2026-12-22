export const queueSelect = {
  id: true,
  createdAt: true,
  aiRiskLevel: true,
  aiRiskScore: true,
  resource: {
    select: {
      id: true,
      type: true,
      title: true,
      subject: { select: { id: true, code: true, name: true } },
      uploader: { select: { id: true, displayName: true, isTrusted: true } },
      files: { select: { scanStatus: true } },
    },
  },
  solution: {
    select: {
      id: true,
      contentMd: true,
      author: { select: { id: true, displayName: true, isTrusted: true } },
      resource: { select: { title: true } },
      images: { select: { scanStatus: true } },
    },
  },
} as const;
