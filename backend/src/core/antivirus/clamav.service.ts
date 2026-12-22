import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connect, type Socket } from 'node:net';
import type { Readable } from 'node:stream';
import type { Env } from '../../config/env';
import {
  CHUNK_BYTES,
  CONNECT_TIMEOUT_MS,
  IDLE_TIMEOUT_MS,
  MAX_REPLY_BYTES,
} from './antivirus.constants';
import { ScannerUnavailableError, type ScanResult } from './antivirus.types';

interface Target {
  host: string;
  port: number;
}

/**
 * Talks to clamd with INSTREAM over TCP: `zINSTREAM\0`, then chunks of
 * [4-byte big-endian length][bytes], then a zero length. clamd answers
 * `stream: OK`, `stream: <signature> FOUND` or `... ERROR`, ended by `\0`.
 */
@Injectable()
export class ClamavService {
  private readonly logger = new Logger(ClamavService.name);
  private readonly target: Target | undefined;

  constructor(config: ConfigService<Env, true>) {
    const host = config.get('CLAMAV_HOST', { infer: true });
    const port = config.get('CLAMAV_PORT', { infer: true });
    if (!host) {
      this.logger.warn(
        'ClamAV is not configured: files stay PENDING and cannot be approved',
      );
      return;
    }
    this.target = { host, port };
  }

  get isConfigured(): boolean {
    return this.target !== undefined;
  }

  /**
   * Streams `input` to clamd. Rejects with ScannerUnavailableError for scanner problems, or
   * with the input's own error when reading the file fails. Never buffers the whole file.
   */
  scan(input: Readable, idleTimeoutMs = IDLE_TIMEOUT_MS): Promise<ScanResult> {
    const target = this.target;
    if (!target) {
      return Promise.reject(new ScannerUnavailableError('not configured'));
    }
    return new Promise<ScanResult>((resolve, reject) => {
      const socket = connect(target);
      let reply = Buffer.alloc(0);
      let settled = false;

      const finish = (error: Error | null, result?: ScanResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        socket.destroy();
        if (error) reject(error);
        else resolve(result as ScanResult);
      };
      const unavailable = (reason: string) =>
        finish(new ScannerUnavailableError(reason));

      const connectTimer = setTimeout(
        () => unavailable('connect timeout'),
        CONNECT_TIMEOUT_MS,
      );
      socket.setTimeout(idleTimeoutMs, () => unavailable('idle timeout'));
      socket.on('error', (error) => unavailable(`socket ${errorName(error)}`));
      socket.on('close', () => unavailable('closed without a reply'));
      socket.on('data', (data: Buffer) => {
        reply = Buffer.concat([reply, data]);
        const end = reply.indexOf(0);
        if (end === -1) {
          if (reply.length > MAX_REPLY_BYTES) unavailable('reply too long');
          return;
        }
        const text = reply.subarray(0, end).toString('utf8').trim();
        const parsed = parseReply(text);
        if (parsed) finish(null, parsed);
        else unavailable(`clamd said: ${text.slice(0, 200)}`);
      });
      socket.once('connect', () => {
        clearTimeout(connectTimer);
        this.pump(input, socket, () => settled).catch((error: unknown) =>
          finish(
            error instanceof Error ? error : new Error('input stream failed'),
          ),
        );
      });
    });
  }

  private async pump(
    input: Readable,
    socket: Socket,
    stopped: () => boolean,
  ): Promise<void> {
    if (!socket.write('zINSTREAM\0')) await drained(socket);
    for await (const chunk of input as AsyncIterable<Buffer | string>) {
      if (stopped()) return;
      const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      for (let offset = 0; offset < data.length; offset += CHUNK_BYTES) {
        const part = data.subarray(offset, offset + CHUNK_BYTES);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(part.length);
        if (stopped()) return;
        if (!socket.write(Buffer.concat([length, part]))) {
          await drained(socket);
        }
      }
    }
    if (!stopped()) socket.write(Buffer.alloc(4));
  }
}

/** `stream: OK` → clean, `stream: Name FOUND` → infected, anything else → null. */
export function parseReply(text: string): ScanResult | null {
  if (text === 'stream: OK') return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(text);
  return found ? { clean: false, signature: found[1] } : null;
}

/** Resolves once the socket can take more data, or is gone. */
function drained(socket: Socket): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      socket.off('drain', done);
      socket.off('close', done);
      resolve();
    };
    socket.on('drain', done);
    socket.on('close', done);
  });
}

function errorName(error: Error): string {
  const code = (error as NodeJS.ErrnoException).code;
  return code ?? error.name;
}
