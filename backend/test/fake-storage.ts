import { Readable } from 'node:stream';
import type {
  DownloadUrlOptions,
  ListedObject,
  StoredObject,
  UploadUrlOptions,
} from '../src/core/storage/storage.types';
import { AppException } from '../src/shared/errors/app.exception';
import { ErrorCode } from '../src/shared/errors/error-code';

/** StorageService in memory, for e2e tests. `put` plays the browser's PUT to a presigned link. */
export class FakeStorage {
  readonly objects = new Map<string, Buffer>();
  /** Pretend an object has this size, without holding the bytes. */
  readonly fakeSizes = new Map<string, number>();
  readonly signed: { key: string; options: UploadUrlOptions }[] = [];
  readonly downloads: { key: string; options: DownloadUrlOptions }[] = [];
  /** Objects count as just written unless a test gives them a date. */
  readonly modified = new Map<string, Date>();
  /** Every key opened for reading, in order. */
  readonly reads: string[] = [];
  /** When true, every read stream fails after its first chunk, like a dropped R2 connection. */
  failReads = false;
  /** Runs after each copy: lets a test change the source once the copy exists. */
  afterCopy?: (fromKey: string, toKey: string) => void;

  createUploadUrl(key: string, options: UploadUrlOptions): Promise<string> {
    this.signed.push({ key, options });
    return Promise.resolve(`https://fake-r2.test/${key}?X-Amz-Signature=x`);
  }

  createDownloadUrl(key: string, options: DownloadUrlOptions): Promise<string> {
    this.downloads.push({ key, options });
    return Promise.resolve(`https://fake-r2.test/${key}?X-Amz-Signature=get`);
  }

  list(prefix: string, limit: number): Promise<ListedObject[]> {
    return Promise.resolve(
      this.keysUnder(prefix)
        .slice(0, limit)
        .map((key) => ({
          key,
          lastModified: this.modified.get(key) ?? new Date(),
        })),
    );
  }

  getSize(key: string): Promise<number | null> {
    const size = this.fakeSizes.get(key) ?? this.objects.get(key)?.length;
    return Promise.resolve(size ?? null);
  }

  copy(fromKey: string, toKey: string): Promise<boolean> {
    const body = this.objects.get(fromKey);
    if (!body) return Promise.resolve(false);
    // A real copy: changing the source afterwards must not change it.
    this.objects.set(toKey, Buffer.from(body));
    this.afterCopy?.(fromKey, toKey);
    return Promise.resolve(true);
  }

  openRead(key: string): Promise<StoredObject> {
    this.reads.push(key);
    const body = this.objects.get(key);
    // The real service hides every R2 failure behind this code.
    if (!body) {
      return Promise.reject(new AppException(ErrorCode.STORAGE_ERROR));
    }
    // A byte stream like an HTTP response from R2: small chunks first, larger ones after.
    const chunks: Buffer[] = [];
    for (let i = 0; i < body.length;) {
      const size = i < 4096 ? 16 : 1024 * 1024;
      chunks.push(body.subarray(i, i + size));
      i += size;
    }
    if (!this.failReads) {
      return Promise.resolve({
        stream: Readable.from(chunks, { objectMode: false }),
        sizeBytes: body.length,
      });
    }
    let sent = false;
    const failing = new Readable({
      read() {
        if (sent) {
          this.destroy(new Error('connection reset'));
        } else {
          sent = true;
          this.push(chunks[0]);
        }
      },
    });
    return Promise.resolve({ stream: failing, sizeBytes: body.length });
  }

  delete(keys: string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
    return Promise.resolve();
  }

  /** The staging key a link was signed for. */
  static keyOf(url: string): string {
    return decodeURIComponent(new URL(url).pathname.slice(1));
  }

  put(url: string, body: Buffer) {
    this.objects.set(FakeStorage.keyOf(url), body);
  }

  keysUnder(prefix: string): string[] {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix));
  }
}
