export type ScanResult = { clean: true } | { clean: false; signature: string };

/**
 * clamd is not configured, cannot be reached, timed out or answered an error.
 * Internal to the jobs: never an API error code.
 */
export class ScannerUnavailableError extends Error {
  override readonly name = 'ScannerUnavailableError';
}
