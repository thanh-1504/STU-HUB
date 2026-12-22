import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env';
import { AppException } from '../../../shared/errors/app.exception';
import { ErrorCode } from '../../../shared/errors/error-code';
import { StorageService } from '../storage.service';

const configured = {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'test-key-id',
  R2_SECRET_ACCESS_KEY: 'test-key-secret',
  R2_BUCKET: 'stuhub-test',
};

const configOf = (values: Partial<Record<keyof Env, string>>) =>
  ({
    get: (name: keyof Env) => values[name],
  }) as unknown as ConfigService<Env, true>;

describe('StorageService', () => {
  // Signing is done locally, so these tests need no network.
  it('signs an upload link that fixes the type and the size', async () => {
    const storage = new StorageService(configOf(configured));

    const url = new URL(
      await storage.createUploadUrl('staging/user-1/upload-1', {
        contentType: 'application/pdf',
        sizeBytes: 2400000,
        expiresInSec: 900,
      }),
    );

    expect(url.origin).toBe(
      `https://${configured.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    );
    expect(url.pathname).toBe('/stuhub-test/staging/user-1/upload-1');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-length;content-type;host',
    );
    // A checksum parameter would make R2 refuse the browser's PUT.
    expect(url.search).not.toMatch(/checksum/i);
    expect(url.search).not.toContain(configured.R2_SECRET_ACCESS_KEY);
  });

  it('signs a download link with the original name and the stored type', async () => {
    const storage = new StorageService(configOf(configured));
    const url = new URL(
      await storage.createDownloadUrl('resources/r/f.pdf', {
        disposition: 'attachment',
        fileName: 'Đề "cuối kỳ" (1).pdf',
        contentType: 'application/pdf',
        expiresInSec: 300,
      }),
    );
    expect(url.pathname).toBe('/stuhub-test/resources/r/f.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('response-content-type')).toBe(
      'application/pdf',
    );
    const header = url.searchParams.get('response-content-disposition') ?? '';
    expect(header).toMatch(
      /^attachment; filename="De _cuoi ky_ \(1\)\.pdf"; filename\*=UTF-8''/,
    );
    const encoded = header.split("UTF-8''")[1];
    expect(encoded).toMatch(/^[A-Za-z0-9%._-]+$/);
    expect(decodeURIComponent(encoded)).toBe('Đề "cuối kỳ" (1).pdf');
  });

  it('answers STORAGE_ERROR when R2 is not configured', async () => {
    const storage = new StorageService(configOf({}));
    const error: unknown = await storage
      .getSize('any-key')
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe(ErrorCode.STORAGE_ERROR);
    await expect(storage.delete([])).resolves.toBeUndefined();
  });
});
