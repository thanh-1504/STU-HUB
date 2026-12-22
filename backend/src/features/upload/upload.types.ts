import type { FileKind } from '../../generated/prisma/enums';

export interface FileTypeRule {
  kind: FileKind;
  mimeType: string;
  /** Types the browser may declare. */
  declared: readonly string[];
  /** Types the content may be detected as; `mimeType` is what gets stored. */
  detected: readonly string[];
  extensions: readonly string[];
}

export interface UploadRules {
  maxFiles: number;
  maxBytes: number;
  types: readonly FileTypeRule[];
}

export interface FileToAccept {
  uploadId: string;
  originalName: string;
}

/** A checked copy under its final key. */
export interface AcceptedImage {
  r2Key: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface AcceptedFile extends AcceptedImage {
  originalName: string;
  fileKind: FileKind;
}
