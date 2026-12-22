import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import type { Env } from '../../config/env';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { DELETE_BATCH, R2_TIMEOUTS } from './storage.constants';
import { contentDisposition } from './storage.helpers';
import type {
  DownloadUrlOptions,
  ListedObject,
  StoredObject,
  UploadUrlOptions,
} from './storage.types';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client | undefined;
  private readonly bucket: string;

  constructor(config: ConfigService<Env, true>) {
    const accountId = config.get('R2_ACCOUNT_ID', { infer: true });
    const accessKeyId = config.get('R2_ACCESS_KEY_ID', { infer: true });
    const secretAccessKey = config.get('R2_SECRET_ACCESS_KEY', {
      infer: true,
    });
    this.bucket = config.get('R2_BUCKET', { infer: true }) ?? '';
    if (!accountId || !accessKeyId || !secretAccessKey || !this.bucket) {
      this.logger.warn('R2 is not configured: uploads answer STORAGE_ERROR');
      return;
    }
    this.client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: R2_TIMEOUTS,
    });
  }

  createUploadUrl(key: string, options: UploadUrlOptions): Promise<string> {
    return this.call('sign', key, (client) =>
      getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ContentType: options.contentType,
          ContentLength: options.sizeBytes,
        }),
        {
          expiresIn: options.expiresInSec,
          signableHeaders: new Set(['content-type', 'content-length']),
        },
      ),
    );
  }

  /** Presigned GET that makes the browser show or save the file under its original name. */
  createDownloadUrl(key: string, options: DownloadUrlOptions): Promise<string> {
    return this.call('sign', key, (client) =>
      getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ResponseContentType: options.contentType,
          ResponseContentDisposition: contentDisposition(
            options.disposition,
            options.fileName,
          ),
        }),
        { expiresIn: options.expiresInSec },
      ),
    );
  }

  /** Up to `limit` objects under a prefix, read page by page. */
  list(prefix: string, limit: number): Promise<ListedObject[]> {
    return this.call('list', prefix, async (client) => {
      const found: ListedObject[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            ContinuationToken: token,
            MaxKeys: Math.min(1000, limit - found.length),
          }),
        );
        for (const item of page.Contents ?? []) {
          if (item.Key && item.LastModified) {
            found.push({ key: item.Key, lastModified: item.LastModified });
          }
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token && found.length < limit);
      return found.slice(0, limit);
    });
  }

  getSize(key: string): Promise<number | null> {
    return this.call('head', key, async (client) => {
      try {
        const head = await client.send(
          new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        );
        return head.ContentLength ?? 0;
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    });
  }

  /** False when the source does not exist. */
  copy(fromKey: string, toKey: string): Promise<boolean> {
    return this.call('copy', toKey, async (client) => {
      try {
        await client.send(
          new CopyObjectCommand({
            Bucket: this.bucket,
            Key: toKey,
            CopySource: `${this.bucket}/${fromKey}`,
          }),
        );
        return true;
      } catch (error) {
        // Not every 404: a missing bucket is one too, and that is our fault.
        if (error instanceof S3ServiceException && error.name === 'NoSuchKey') {
          return false;
        }
        throw error;
      }
    });
  }

  openRead(key: string): Promise<StoredObject> {
    return this.call('read', key, async (client) => {
      const object = await client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!(object.Body instanceof Readable)) {
        throw new Error('R2 returned a body that is not a Node stream');
      }
      return { stream: object.Body, sizeBytes: object.ContentLength };
    });
  }

  delete(keys: string[]): Promise<void> {
    if (keys.length === 0) return Promise.resolve();
    return this.call('delete', `${keys.length} keys`, async (client) => {
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const batch = keys.slice(i, i + DELETE_BATCH);
        const result = await client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
          }),
        );
        if (result.Errors?.length) {
          throw new Error(`R2 kept ${result.Errors.length} objects`);
        }
      }
    });
  }

  private async call<T>(
    action: string,
    target: string,
    work: (client: S3Client) => Promise<T>,
  ): Promise<T> {
    if (!this.client) throw new AppException(ErrorCode.STORAGE_ERROR);
    try {
      return await work(this.client);
    } catch (error) {
      if (error instanceof AppException) throw error;
      const name = error instanceof Error ? error.name : 'unknown';
      this.logger.error(`R2 ${action} failed target=${target} error=${name}`);
      throw new AppException(ErrorCode.STORAGE_ERROR);
    }
  }
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.name === 'NotFound' || error.$metadata.httpStatusCode === 404)
  );
}
