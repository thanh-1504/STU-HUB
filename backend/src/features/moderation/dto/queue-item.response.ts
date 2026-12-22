import type {
  ResourceType,
  RiskLevel,
  ScanStatus,
} from '../../../generated/prisma/enums';
import { overallScanStatus, toExcerpt } from '../moderation.helpers';
import type { QueueTargetType } from '../moderation.types';

interface Person {
  id: string;
  displayName: string;
  isTrusted: boolean;
}

/** `targetType` says which of `resource` and `solution` is set; the other is null. */
export interface QueueItemResponse {
  reviewId: string;
  targetType: QueueTargetType;
  createdAt: string;
  aiRiskLevel: RiskLevel | null;
  aiRiskScore: number | null;
  resource: {
    id: string;
    type: ResourceType;
    title: string;
    subject: { id: string; code: string; name: string };
    uploader: Person | null;
    fileCount: number;
    scanStatus: ScanStatus;
  } | null;
  solution: {
    id: string;
    excerpt: string;
    resourceTitle: string;
    author: Person | null;
    imageCount: number;
    /** CLEAN also when there are no images. */
    scanStatus: ScanStatus;
  } | null;
}

interface QueueResourceRow {
  id: string;
  type: ResourceType;
  title: string;
  subject: { id: string; code: string; name: string };
  uploader: Person | null;
  files: { scanStatus: ScanStatus }[];
}

interface QueueSolutionRow {
  id: string;
  contentMd: string;
  author: Person | null;
  resource: { title: string };
  images: { scanStatus: ScanStatus }[];
}

interface QueueRow {
  id: string;
  createdAt: Date;
  aiRiskLevel: RiskLevel | null;
  aiRiskScore: number | null;
  resource: QueueResourceRow | null;
  solution: QueueSolutionRow | null;
}

const toPerson = (row: Person | null): Person | null =>
  row && {
    id: row.id,
    displayName: row.displayName,
    isTrusted: row.isTrusted,
  };

/** Never returns anyone's email. */
export function toQueueItemResponse(review: QueueRow): QueueItemResponse {
  const { resource, solution } = review;
  return {
    reviewId: review.id,
    targetType: solution ? 'SOLUTION' : 'RESOURCE',
    createdAt: review.createdAt.toISOString(),
    aiRiskLevel: review.aiRiskLevel,
    aiRiskScore: review.aiRiskScore,
    resource: resource && {
      id: resource.id,
      type: resource.type,
      title: resource.title,
      subject: {
        id: resource.subject.id,
        code: resource.subject.code,
        name: resource.subject.name,
      },
      uploader: toPerson(resource.uploader),
      fileCount: resource.files.length,
      scanStatus: overallScanStatus(
        resource.files.map((file) => file.scanStatus),
      ),
    },
    solution: solution && {
      id: solution.id,
      excerpt: toExcerpt(solution.contentMd),
      resourceTitle: solution.resource.title,
      author: toPerson(solution.author),
      imageCount: solution.images.length,
      scanStatus: overallScanStatus(
        solution.images.map((image) => image.scanStatus),
      ),
    },
  };
}
