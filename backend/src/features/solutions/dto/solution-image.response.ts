import type { ScanStatus } from '../../../generated/prisma/enums';

/** An image everyone may see. The link is temporary: load the solution again for a new one. */
export interface PublicSolutionImageResponse {
  id: string;
  url: string;
  expiresAt: string;
}

/** For the author and moderators: no link until the image is CLEAN, not even for staff. */
export interface SolutionImageResponse {
  id: string;
  scanStatus: ScanStatus;
  url: string | null;
  expiresAt: string | null;
}
