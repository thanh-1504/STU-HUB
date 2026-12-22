import type {
  SolutionSource,
  SolutionStatus,
} from '../../../generated/prisma/enums';
import type { SolutionImageResponse } from './solution-image.response';

export interface OwnSolutionResponse {
  id: string;
  resourceId: string;
  resource: { id: string; title: string };
  source: SolutionSource;
  status: SolutionStatus;
  contentMd: string;
  score: number;
  images: SolutionImageResponse[];
  /** Only while REJECTED: after an edit the old reason no longer applies. */
  rejectionReason: string | null;
  /** Set when a moderator removed the solution; null when the author did. */
  removalReason: string | null;
  createdAt: string;
}

interface OwnSolutionRow extends Omit<
  OwnSolutionResponse,
  'createdAt' | 'images' | 'rejectionReason'
> {
  createdAt: Date;
  reviews: { reason: string | null }[];
}

export function toOwnSolutionResponse(
  row: OwnSolutionRow,
  images: SolutionImageResponse[],
): OwnSolutionResponse {
  return {
    id: row.id,
    resourceId: row.resourceId,
    resource: { id: row.resource.id, title: row.resource.title },
    source: row.source,
    status: row.status,
    contentMd: row.contentMd,
    score: row.score,
    images,
    rejectionReason:
      row.status === 'REJECTED' ? (row.reviews[0]?.reason ?? null) : null,
    removalReason: row.removalReason,
    createdAt: row.createdAt.toISOString(),
  };
}
