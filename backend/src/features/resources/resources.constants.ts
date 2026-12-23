import type { FileKind, ResourceStatus } from '../../generated/prisma/enums';

/** 10 submissions per hour per user (API_SPEC §8). */
export const SUBMIT_LIMIT = { default: { limit: 10, ttl: 60 * 60 * 1000 } };
export const TITLE_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 2000;
export const MIN_ACADEMIC_YEAR = 2000;
/** The uploader may withdraw (hard delete) a resource in these statuses. */
export const WITHDRAWABLE_STATUSES: ResourceStatus[] = ['PENDING', 'REJECTED'];
/** Presigned preview and download links live this long. */
export const FILE_LINK_TTL_SEC = 5 * 60;
/** File kinds a browser can show inline. */
export const PREVIEWABLE_KINDS: FileKind[] = ['PDF', 'IMAGE'];
export const PROCESS_RESOURCE_JOB = 'process-resource';
export const RECOVER_SCANS_JOB = 'recover-resource-scans';
export const CLEAN_ORPHANS_JOB = 'clean-orphan-files';
/** A file still PENDING this long after upload has lost its job. */
export const STUCK_SCAN_AFTER_MS = 15 * 60 * 1000;
/** Resources queued again per recovery run. */
export const RECOVER_BATCH = 100;
export const RESOURCES_PREFIX = 'resources/';

export const SEARCH_MAX_LENGTH = 100;
/** Views remembered at once (about 10 MB); beyond it the oldest are forgotten. */
export const MAX_RECENT_VIEWS = 100_000;
/** Cards under "Bài liên quan". */
export const RELATED_LIMIT = 6;
