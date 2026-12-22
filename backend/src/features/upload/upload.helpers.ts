import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { FileTypeRule } from './upload.types';

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function findDeclaredType(
  types: readonly FileTypeRule[],
  mimeType: string,
  name: string,
): FileTypeRule | undefined {
  const extension = extensionOf(name);
  const declared = mimeType.toLowerCase();
  return types.find(
    (rule) =>
      rule.declared.includes(declared) && rule.extensions.includes(extension),
  );
}

/** Without a `name` (solution images have none) only the content decides. */
export function findDetectedType(
  types: readonly FileTypeRule[],
  detectedMime: string | undefined,
  name?: string,
): FileTypeRule | undefined {
  if (!detectedMime) return undefined;
  const extension = name === undefined ? undefined : extensionOf(name);
  return types.find(
    (rule) =>
      rule.detected.includes(detectedMime) &&
      (extension === undefined || rule.extensions.includes(extension)),
  );
}

export function isKnownExtension(
  types: readonly FileTypeRule[],
  name: string,
): boolean {
  const extension = extensionOf(name);
  return types.some((rule) => rule.extensions.includes(extension));
}

export function isStorageError(error: unknown): boolean {
  return (
    error instanceof AppException && error.code === ErrorCode.STORAGE_ERROR
  );
}

export function stagingKey(userId: string, uploadId: string): string {
  return `staging/${userId}/${uploadId}`;
}

export async function runWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let failure: { reason: unknown } | undefined;
  let next = 0;
  const worker = async () => {
    while (!failure && next < items.length) {
      const index = next++;
      try {
        results[index] = await work(items[index]);
      } catch (reason) {
        failure ??= { reason };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  if (failure) throw failure.reason;
  return results;
}
