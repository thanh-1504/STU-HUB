/** 20 comments per 10 minutes per user (API_SPEC §8). */
export const CREATE_COMMENT_LIMIT = {
  default: { limit: 20, ttl: 10 * 60 * 1000 },
};
export const COMMENT_MAX_LENGTH = 2000;
/** Replies come with their comment in one response, so their number is capped. */
export const MAX_REPLIES = 100;
