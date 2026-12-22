import type { FileKind } from '../../generated/prisma/enums';
import type { FileTypeRule, UploadRules } from './upload.types';

export const UPLOAD_LINK_TTL_SEC = 15 * 60;
export const PARALLEL_FILES = 3;
export const UPLOAD_LIMIT = { default: { limit: 30, ttl: 60 * 60 * 1000 } };

/**
 * The reason a submitter sees when the system rejects a submission. ClamAV also reports
 * files it cannot look into (ZIP with a password, limits exceeded) as FOUND.
 */
export const MALWARE_REJECTION_REASON = 'File có mã độc hoặc không quét được';

/**
 * Younger R2 objects stay: a submission may be in progress, and after a database restore
 * there must be time to save files that are newer than the backup.
 */
export const ORPHAN_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Most objects listed and deleted per clean-up run. */
export const ORPHAN_LIST_LIMIT = 200_000;
export const ORPHAN_DELETE_LIMIT = 10_000;
/**
 * Safety stop: above this many orphans, when they are also more than half of the old
 * objects, the bucket probably belongs to another database, so nothing is deleted.
 */
export const ORPHAN_ALARM_MIN = 20;
/** Keys checked against the database per query. */
export const ORPHAN_CHECK_BATCH = 1000;

const rule = (
  kind: FileKind,
  mimeType: string,
  extensions: string[],
  declared: string[] = [mimeType],
  detected: string[] = [mimeType],
): FileTypeRule => ({ kind, mimeType, extensions, declared, detected });

const IMAGE_TYPES: readonly FileTypeRule[] = [
  rule('IMAGE', 'image/jpeg', ['jpg', 'jpeg']),
  rule('IMAGE', 'image/png', ['png']),
  rule('IMAGE', 'image/webp', ['webp']),
];

const RESOURCE_FILE_TYPES: readonly FileTypeRule[] = [
  rule('PDF', 'application/pdf', ['pdf']),
  ...IMAGE_TYPES,
  // Windows declares ZIP files as application/x-zip-compressed.
  rule(
    'ZIP',
    'application/zip',
    ['zip'],
    ['application/zip', 'application/x-zip-compressed'],
    // A ZIP of a Java or Android project is detected as JAR or APK, which are ZIP files too.
    [
      'application/zip',
      'application/java-archive',
      'application/vnd.android.package-archive',
    ],
  ),
  rule(
    'DOCX',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ['docx'],
  ),
  rule(
    'PPTX',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ['pptx'],
  ),
];

export const UPLOAD_PURPOSES = ['RESOURCE', 'SOLUTION_IMAGE'] as const;

/** What may be uploaded, per purpose (BUSINESS_RULES §3 and §5). */
export const UPLOAD_RULES: Record<
  (typeof UPLOAD_PURPOSES)[number],
  UploadRules
> = {
  RESOURCE: {
    maxFiles: 10,
    maxBytes: 50 * 1024 * 1024,
    types: RESOURCE_FILE_TYPES,
  },
  SOLUTION_IMAGE: {
    maxFiles: 5,
    maxBytes: 10 * 1024 * 1024,
    types: IMAGE_TYPES,
  },
};
