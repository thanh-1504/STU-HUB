import type { Readable } from 'node:stream';
import {
  ScannerUnavailableError,
  type ScanResult,
} from '../src/core/antivirus/antivirus.types';

/** ClamavService for e2e tests: a file is infected when it contains MARK. */
export class FakeScanner {
  static readonly MARK = 'FAKE-VIRUS';
  isConfigured = true;
  down = false;
  scans = 0;
  /** Runs before each answer: lets a test change the database during a scan. */
  beforeAnswer?: () => Promise<void>;

  async scan(input: Readable): Promise<ScanResult> {
    this.scans++;
    if (this.down) throw new ScannerUnavailableError('fake scanner is down');
    const chunks: Buffer[] = [];
    for await (const chunk of input as AsyncIterable<Buffer>) {
      chunks.push(chunk);
    }
    await this.beforeAnswer?.();
    return Buffer.concat(chunks).includes(FakeScanner.MARK)
      ? { clean: false, signature: 'Fake.Virus' }
      : { clean: true };
  }
}
