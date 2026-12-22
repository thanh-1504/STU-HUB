import type { SolutionSource } from '../../../generated/prisma/enums';
import type { PublicSolutionImageResponse } from './solution-image.response';

export interface PublicSolutionResponse {
  id: string;
  resourceId: string;
  /** The UI must label AI solutions. */
  source: SolutionSource;
  contentMd: string;
  score: number;
  /** Null for AI, and once the author deleted their account: tell them apart by `source`. */
  author: { displayName: string } | null;
  images: PublicSolutionImageResponse[];
  createdAt: string;
}

interface PublicSolutionRow extends Omit<
  PublicSolutionResponse,
  'createdAt' | 'images'
> {
  createdAt: Date;
}

export function toPublicSolutionResponse(
  row: PublicSolutionRow,
  images: PublicSolutionImageResponse[],
): PublicSolutionResponse {
  return {
    id: row.id,
    resourceId: row.resourceId,
    source: row.source,
    contentMd: row.contentMd,
    score: row.score,
    author: row.author && { displayName: row.author.displayName },
    images,
    createdAt: row.createdAt.toISOString(),
  };
}
