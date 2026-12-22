import type {
  ResourceStatus,
  ResourceType,
  SolutionSource,
  SolutionStatus,
} from '../../../generated/prisma/enums';
import type { SolutionImageResponse } from './solution-image.response';

/** A solution as moderators see it, without its reviews (those belong to moderation). */
export interface ModerationSolutionResponse {
  id: string;
  resource: {
    id: string;
    type: ResourceType;
    title: string;
    status: ResourceStatus;
  };
  source: SolutionSource;
  status: SolutionStatus;
  contentMd: string;
  score: number;
  images: SolutionImageResponse[];
  author: { id: string; displayName: string; isTrusted: boolean } | null;
  removal: {
    /** Null when the author removed it. */
    reason: string | null;
    removedAt: string;
    removedBy: { id: string; displayName: string } | null;
  } | null;
  createdAt: string;
  /** Sent back with the approval, which fails if the solution was edited since. */
  updatedAt: string;
}

interface ModerationSolutionRow extends Omit<
  ModerationSolutionResponse,
  'removal' | 'images' | 'createdAt' | 'updatedAt'
> {
  removalReason: string | null;
  removedAt: Date | null;
  removedBy: { id: string; displayName: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Never returns the author's email. */
export function toModerationSolutionResponse(
  row: ModerationSolutionRow,
  images: SolutionImageResponse[],
): ModerationSolutionResponse {
  const { resource, author, removedBy } = row;
  return {
    id: row.id,
    resource: {
      id: resource.id,
      type: resource.type,
      title: resource.title,
      status: resource.status,
    },
    source: row.source,
    status: row.status,
    contentMd: row.contentMd,
    score: row.score,
    images,
    author: author && {
      id: author.id,
      displayName: author.displayName,
      isTrusted: author.isTrusted,
    },
    removal: row.removedAt && {
      reason: row.removalReason,
      removedAt: row.removedAt.toISOString(),
      removedBy: removedBy && {
        id: removedBy.id,
        displayName: removedBy.displayName,
      },
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
