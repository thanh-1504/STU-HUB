import { Injectable } from '@nestjs/common';
import { StorageService } from '../../core/storage/storage.service';
import type {
  PublicSolutionImageResponse,
  SolutionImageResponse,
} from './dto/solution-image.response';
import { IMAGE_LINK_TTL_SEC } from './solutions.constants';
import type { ImageRow } from './solutions.types';

/** Turns image rows into responses with temporary links. Only CLEAN images get one. */
@Injectable()
export class SolutionImageLinksService {
  constructor(private readonly storage: StorageService) {}

  /** For the author and moderators: every image, with its scan status. */
  forReview(images: ImageRow[]): Promise<SolutionImageResponse[]> {
    return Promise.all(
      images.map(async (image) => {
        const { id, scanStatus } = image;
        return scanStatus === 'CLEAN'
          ? { id, scanStatus, ...(await this.sign(image)) }
          : { id, scanStatus, url: null, expiresAt: null };
      }),
    );
  }

  forEveryone(images: ImageRow[]): Promise<PublicSolutionImageResponse[]> {
    return Promise.all(
      images
        .filter((image) => image.scanStatus === 'CLEAN')
        .map(async (image) => ({ id: image.id, ...(await this.sign(image)) })),
    );
  }

  /** Signed on this server, without a call to R2. */
  private async sign(image: ImageRow) {
    const expiresAt = new Date(Date.now() + IMAGE_LINK_TTL_SEC * 1000);
    const url = await this.storage.createDownloadUrl(image.r2Key, {
      disposition: 'inline',
      fileName: `image-${image.position + 1}.${image.mimeType.split('/')[1]}`,
      contentType: image.mimeType,
      expiresInSec: IMAGE_LINK_TTL_SEC,
    });
    return { url, expiresAt: expiresAt.toISOString() };
  }
}
