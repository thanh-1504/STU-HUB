/** 20 reports per 10 minutes per user (API_SPEC §8). */
export const CREATE_REPORT_LIMIT = {
  default: { limit: 20, ttl: 10 * 60 * 1000 },
};
export const DETAILS_MAX_LENGTH = 1000;
/** Same limit as the reason of a removal in `moderation` (BUSINESS_RULES §4). */
export const REASON_MAX_LENGTH = 1000;
/** Characters of a solution shown in the list. */
export const EXCERPT_LENGTH = 200;

export const REPORT_TARGET_TYPES = ['RESOURCE', 'SOLUTION', 'COMMENT'] as const;
/** Phase 6 adds FIX_ANSWER_KEY, together with the answer keys. */
export const REPORT_ACTIONS = ['DISMISS', 'REMOVE_TARGET'] as const;
