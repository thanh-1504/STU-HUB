import type { ModerationSolutionResponse } from '../../solutions/dto/moderation-solution.response';
import type { ReviewHistoryItem } from '../submission.types';

export interface ModSolutionResponse extends ModerationSolutionResponse {
  /** Newest first; one per edit after a decision. Empty for AI solutions. */
  reviews: ReviewHistoryItem[];
}
