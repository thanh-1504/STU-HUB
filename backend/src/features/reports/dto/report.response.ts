import type {
  ReportReason,
  ReportStatus,
  ResourceStatus,
  ResourceType,
  SolutionSource,
  SolutionStatus,
} from '../../../generated/prisma/enums';
import { EXCERPT_LENGTH } from '../reports.constants';
import type { ReportTargetType } from '../reports.types';

interface Person {
  id: string;
  displayName: string;
}

interface ResourceRef {
  id: string;
  title: string;
}

export interface CreatedReportResponse {
  id: string;
  status: ReportStatus;
  createdAt: string;
}

export interface ResolvedReportResponse {
  id: string;
  status: ReportStatus;
  resolvedAt: string;
  /** Reports closed by this decision, this one included. */
  closedCount: number;
}

interface ReportBase {
  id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
}

interface ReportedResource extends ResourceRef {
  type: ResourceType;
  status: ResourceStatus;
  uploader: Person | null;
}

interface ReportedSolution {
  id: string;
  source: SolutionSource;
  status: SolutionStatus;
  author: Person | null;
  resource: ResourceRef;
}

interface ReportedComment {
  id: string;
  /** Also when the comment is deleted: moderators need the evidence. */
  body: string;
  /** Set when it hangs on a solution. */
  solutionId: string | null;
  author: Person | null;
  resource: ResourceRef;
}

/** `targetType` says which of `resource`, `solution` and `comment` is set. */
export interface ReportResponse extends ReportBase {
  targetType: ReportTargetType;
  createdAt: string;
  /** Open reports on the same item, from anyone. */
  openReportCount: number;
  resource: ReportedResource | null;
  solution: (ReportedSolution & { excerpt: string }) | null;
  comment: (ReportedComment & { deletedAt: string | null }) | null;
  resolvedBy: Person | null;
  resolvedAt: string | null;
}

interface ReportRow extends ReportBase {
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedBy: Person | null;
  resource: ReportedResource | null;
  solution: (ReportedSolution & { contentMd: string }) | null;
  comment: (ReportedComment & { deletedAt: Date | null }) | null;
}

const toPerson = (row: Person | null): Person | null =>
  row && { id: row.id, displayName: row.displayName };

const toResourceRef = (row: ResourceRef): ResourceRef => ({
  id: row.id,
  title: row.title,
});

/** Never says who reported. */
export function toReportResponse(
  row: ReportRow,
  openReportCount: number,
): ReportResponse {
  const { resource, solution, comment } = row;
  return {
    id: row.id,
    targetType: resource ? 'RESOURCE' : solution ? 'SOLUTION' : 'COMMENT',
    reason: row.reason,
    details: row.details,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    openReportCount,
    resource: resource && {
      ...toResourceRef(resource),
      type: resource.type,
      status: resource.status,
      uploader: toPerson(resource.uploader),
    },
    solution: solution && {
      id: solution.id,
      source: solution.source,
      status: solution.status,
      excerpt: toExcerpt(solution.contentMd),
      author: toPerson(solution.author),
      resource: toResourceRef(solution.resource),
    },
    comment: comment && {
      id: comment.id,
      body: comment.body,
      deletedAt: comment.deletedAt?.toISOString() ?? null,
      solutionId: comment.solutionId,
      author: toPerson(comment.author),
      resource: toResourceRef(comment.resource),
    },
    resolvedBy: toPerson(row.resolvedBy),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

/** The start of a solution on one line. Counts whole characters. */
function toExcerpt(contentMd: string): string {
  const chars = [...contentMd.replace(/\s+/g, ' ').trim()];
  return chars.length <= EXCERPT_LENGTH
    ? chars.join('')
    : `${chars.slice(0, EXCERPT_LENGTH).join('')}…`;
}
