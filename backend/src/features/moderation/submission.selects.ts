export const reviewHistorySelect = {
  id: true,
  decision: true,
  reason: true,
  aiRiskLevel: true,
  aiRiskScore: true,
  aiReasons: true,
  decidedAt: true,
  createdAt: true,
  reviewer: { select: { id: true, displayName: true } },
} as const;
