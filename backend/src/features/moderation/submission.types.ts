import type { ReviewDecision, RiskLevel } from '../../generated/prisma/enums';

/** What a review is about: exactly one of the two. */
export type ReviewTarget = { resourceId: string } | { solutionId: string };

interface Decision {
  decision: ReviewDecision;
  /** Null only for the system's rejection after the virus scan. */
  reviewerId: string | null;
  reason: string | null;
}

export type ResourceDecision = Decision & { resourceId: string };
export type SolutionDecision = Decision & { solutionId: string };

export interface ReviewHistoryItem {
  id: string;
  decision: ReviewDecision | null;
  reason: string | null;
  reviewer: { id: string; displayName: string } | null;
  aiRiskLevel: RiskLevel | null;
  aiRiskScore: number | null;
  aiReasons: unknown;
  decidedAt: string | null;
  createdAt: string;
}
