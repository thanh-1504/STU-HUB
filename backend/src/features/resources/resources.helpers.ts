const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

/** The current year in Vietnam, the latest academic year a resource may have. */
export function currentVietnamYear(now: Date = new Date()): number {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS).getUTCFullYear();
}
