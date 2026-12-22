import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { ScanResult } from '../../core/antivirus/antivirus.types';
import { ClamavService } from '../../core/antivirus/clamav.service';
import { StorageService } from '../../core/storage/storage.service';
import type { StoredObject } from '../../core/storage/storage.types';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { CreateUploadsDto } from './dto/create-uploads.dto';
import type { UploadLinkResponse } from './dto/upload-link.response';
import {
  PARALLEL_FILES,
  UPLOAD_LINK_TTL_SEC,
  UPLOAD_RULES,
} from './upload.constants';
import {
  extensionOf,
  findDeclaredType,
  findDetectedType,
  isKnownExtension,
  runWithLimit,
  stagingKey,
} from './upload.helpers';
import type {
  AcceptedFile,
  AcceptedImage,
  FileToAccept,
  FileTypeRule,
  UploadRules,
} from './upload.types';

/** One staging object on its way to its final key. */
interface PlannedCopy {
  uploadId: string;
  r2Key: string;
  /** Its extension must match the content; undefined: only the content counts. */
  originalName?: string;
}

const tooLarge = ({ maxBytes }: UploadRules) =>
  new AppException(ErrorCode.FILE_TOO_LARGE, { maxBytes });

@Injectable()
export class UploadService {
  private readonly logger = new Logger(UploadService.name);

  constructor(
    private readonly storage: StorageService,
    private readonly clamav: ClamavService,
  ) {}

  /** False in development without ClamAV: files then stay PENDING. */
  get scannerReady(): boolean {
    return this.clamav.isConfigured;
  }

  /**
   * Streams a stored file to ClamAV. Throws STORAGE_ERROR when R2 fails (also when the
   * object is gone) and ScannerUnavailableError when ClamAV does.
   */
  scanFile(key: string): Promise<ScanResult> {
    return this.readCopy(key, ({ stream }) => this.clamav.scan(stream));
  }

  async createUploadLinks(
    userId: string,
    dto: CreateUploadsDto,
  ): Promise<UploadLinkResponse[]> {
    const rules = UPLOAD_RULES[dto.purpose];
    this.assertFileCount(dto.files.length, rules);
    for (const file of dto.files) {
      if (!findDeclaredType(rules.types, file.mimeType, file.name)) {
        throw new AppException(ErrorCode.INVALID_FILE_TYPE);
      }
      if (file.sizeBytes > rules.maxBytes) throw tooLarge(rules);
    }

    const expiresAt = new Date(
      Date.now() + UPLOAD_LINK_TTL_SEC * 1000,
    ).toISOString();
    const links = await Promise.all(
      dto.files.map(async (file) => {
        const uploadId = randomUUID();
        const url = await this.storage.createUploadUrl(
          stagingKey(userId, uploadId),
          {
            contentType: file.mimeType,
            sizeBytes: file.sizeBytes,
            expiresInSec: UPLOAD_LINK_TTL_SEC,
          },
        );
        return { uploadId, url, expiresAt };
      }),
    );
    this.logger.log(`upload links userId=${userId} count=${links.length}`);
    return links;
  }

  /** The files of a resource: copied under `keyPrefix`, then checked there. */
  async acceptFiles(
    userId: string,
    files: readonly FileToAccept[],
    keyPrefix: string,
  ): Promise<AcceptedFile[]> {
    const rules = UPLOAD_RULES.RESOURCE;
    this.assertFileCount(files.length, rules);
    for (const file of files) {
      if (!isKnownExtension(rules.types, file.originalName)) {
        throw new AppException(ErrorCode.INVALID_FILE_TYPE);
      }
    }

    const planned = files.map((file) => ({
      ...file,
      r2Key: `${keyPrefix}/${randomUUID()}.${extensionOf(file.originalName)}`,
    }));
    const accepted = await this.acceptAll(userId, planned, rules, keyPrefix);
    return accepted.map(({ file, type }, i) => ({
      ...file,
      originalName: planned[i].originalName,
      fileKind: type.kind,
    }));
  }

  /**
   * The new images of a solution, in order. They have no name, so the content alone gives
   * the type, and the keys have no extension.
   */
  async acceptSolutionImages(
    userId: string,
    uploadIds: readonly string[],
    keyPrefix: string,
  ): Promise<AcceptedImage[]> {
    const rules = UPLOAD_RULES.SOLUTION_IMAGE;
    this.assertFileCount(uploadIds.length, rules);
    const planned = uploadIds.map((uploadId) => ({
      uploadId,
      r2Key: `${keyPrefix}/${randomUUID()}`,
    }));
    const accepted = await this.acceptAll(userId, planned, rules, keyPrefix);
    return accepted.map(({ file }) => file);
  }

  /** TOO_MANY_FILES above the limit; an edit counts kept and new images together. */
  assertSolutionImageCount(count: number): void {
    this.assertFileCount(count, UPLOAD_RULES.SOLUTION_IMAGE);
  }

  async discard(keys: string[], context: string): Promise<void> {
    try {
      await this.storage.delete(keys);
    } catch {
      this.logger.warn(`could not delete ${keys.length} R2 objects ${context}`);
    }
  }

  async removeStaging(userId: string, uploadIds: string[]): Promise<void> {
    if (uploadIds.length === 0) return;
    try {
      await this.storage.delete(uploadIds.map((id) => stagingKey(userId, id)));
    } catch {
      this.logger.warn(`could not delete staging objects userId=${userId}`);
    }
  }

  private assertFileCount(count: number, { maxFiles }: UploadRules) {
    if (count > maxFiles) {
      throw new AppException(ErrorCode.TOO_MANY_FILES, { maxFiles });
    }
  }

  /** All or nothing: after a failure no copy stays. */
  private async acceptAll(
    userId: string,
    planned: readonly PlannedCopy[],
    rules: UploadRules,
    keyPrefix: string,
  ) {
    try {
      return await runWithLimit(planned, PARALLEL_FILES, (file) =>
        this.acceptOne(userId, file, rules),
      );
    } catch (error) {
      await this.discard(
        planned.map((file) => file.r2Key),
        `prefix=${keyPrefix}`,
      );
      throw error;
    }
  }

  private async acceptOne(
    userId: string,
    file: PlannedCopy,
    rules: UploadRules,
  ): Promise<{ file: AcceptedImage; type: FileTypeRule }> {
    const staging = stagingKey(userId, file.uploadId);
    const stagedSize = await this.storage.getSize(staging);
    if (stagedSize === null) throw new AppException(ErrorCode.UPLOAD_NOT_FOUND);
    if (stagedSize > rules.maxBytes) throw tooLarge(rules);

    // Gone since the size check: another submission of the same upload just finished.
    if (!(await this.storage.copy(staging, file.r2Key))) {
      throw new AppException(ErrorCode.UPLOAD_NOT_FOUND);
    }
    const detected = await this.detectMime(file.r2Key);
    const type = findDetectedType(rules.types, detected, file.originalName);
    if (!type) throw new AppException(ErrorCode.INVALID_FILE_TYPE);
    const { sha256, sizeBytes } = await this.digest(file.r2Key, rules);

    return {
      file: { r2Key: file.r2Key, mimeType: type.mimeType, sizeBytes, sha256 },
      type,
    };
  }

  private detectMime(key: string): Promise<string | undefined> {
    return this.readCopy(
      key,
      async ({ stream, sizeBytes }) => {
        const { fileTypeFromTokenizer } = await import('file-type');
        const { fromStream } = await import('strtok3');
        // Without the size, file-type gives up on a ZIP after a 1 MB entry and misses DOCX and PPTX.
        const tokenizer = await fromStream(stream, {
          fileInfo: { size: sizeBytes },
        });
        return (await fileTypeFromTokenizer(tokenizer))?.mime;
      },
      () => new AppException(ErrorCode.INVALID_FILE_TYPE),
    );
  }

  private digest(
    key: string,
    rules: UploadRules,
  ): Promise<{ sha256: string; sizeBytes: number }> {
    return this.readCopy(key, async ({ stream }) => {
      const hash = createHash('sha256');
      let sizeBytes = 0;
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        sizeBytes += chunk.length;
        if (sizeBytes > rules.maxBytes) throw tooLarge(rules);
        hash.update(chunk);
      }
      return { sha256: hash.digest('hex'), sizeBytes };
    });
  }

  private async readCopy<T>(
    key: string,
    read: (object: StoredObject) => Promise<T>,
    onReadError?: () => AppException,
  ): Promise<T> {
    const object = await this.storage.openRead(key);
    const { stream } = object;
    let streamFailed = false;
    stream.once('error', () => {
      streamFailed = true;
    });
    try {
      return await read(object);
    } catch (error) {
      if (error instanceof AppException) throw error;
      const name = error instanceof Error ? error.name : typeof error;
      if (streamFailed) {
        this.logger.warn(`R2 read failed key=${key} error=${name}`);
        throw new AppException(ErrorCode.STORAGE_ERROR);
      }
      if (!onReadError) throw error;
      this.logger.warn(`unreadable file key=${key} error=${name}`);
      throw onReadError();
    } finally {
      stream.destroy();
    }
  }
}
