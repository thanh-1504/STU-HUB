import type { Readable } from 'node:stream';

export interface StoredObject {
  stream: Readable;
  /** Undefined when R2 does not announce it. */
  sizeBytes: number | undefined;
}

export interface UploadUrlOptions {
  contentType: string;
  sizeBytes: number;
  expiresInSec: number;
}

export interface DownloadUrlOptions {
  /** `inline` opens it in the browser, `attachment` saves it. */
  disposition: 'inline' | 'attachment';
  fileName: string;
  contentType: string;
  expiresInSec: number;
}

export interface ListedObject {
  key: string;
  lastModified: Date;
}
