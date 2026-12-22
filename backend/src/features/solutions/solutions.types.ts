import type { ScanStatus } from '../../generated/prisma/enums';

/** What a link to an image needs. `r2Key` never leaves the feature. */
export interface ImageRow {
  id: string;
  r2Key: string;
  mimeType: string;
  position: number;
  scanStatus: ScanStatus;
}

/** One place in the ordered image list of an edit. */
export type ImageInput = { imageId: string } | { uploadId: string };
