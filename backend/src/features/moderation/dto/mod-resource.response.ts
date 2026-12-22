import type { ModerationResourceResponse } from '../../resources/dto/moderation-resource.response';
import type { ReviewHistoryItem } from '../submission.types';

export interface ModResourceResponse extends ModerationResourceResponse {
  /** Newest first. Decided without a reviewer: the system rejected it (virus scan). */
  reviews: ReviewHistoryItem[];
}
