import type {
  ResourceType,
  SolutionStatus,
} from '../../generated/prisma/enums';

/** 10 new solutions per hour per user (API_SPEC §8). */
export const CREATE_SOLUTION_LIMIT = {
  default: { limit: 10, ttl: 60 * 60 * 1000 },
};
/** Edits per solution per day in Vietnam: each one will cost an AI risk score. */
export const EDITS_PER_DAY = 10;
export const CONTENT_MAX_LENGTH = 20_000;
/** Documents have no solutions. */
export const SOLVABLE_TYPES: ResourceType[] = ['EXAM', 'LAB'];
/** Never public, so the author may delete them for good. */
export const WITHDRAWABLE_STATUSES: SolutionStatus[] = ['PENDING', 'REJECTED'];
export const EDITABLE_STATUSES: SolutionStatus[] = [
  'PENDING',
  'APPROVED',
  'REJECTED',
];

/** Longer than for resource files, so a reader who scrolls slowly still gets the images. */
export const IMAGE_LINK_TTL_SEC = 15 * 60;
export const SOLUTIONS_PREFIX = 'solutions/';

export const PROCESS_SOLUTION_JOB = 'process-solution';
export const RECOVER_SOLUTION_SCANS_JOB = 'recover-solution-scans';
export const CLEAN_ORPHAN_IMAGES_JOB = 'clean-orphan-solution-images';
/** An image still PENDING this long after upload has lost its job. */
export const STUCK_SCAN_AFTER_MS = 15 * 60 * 1000;
/** Solutions queued again per recovery run. */
export const RECOVER_BATCH = 100;
