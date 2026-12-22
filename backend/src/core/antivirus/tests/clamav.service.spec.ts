import type { ConfigService } from '@nestjs/config';
import {
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';
import { Readable } from 'node:stream';
import type { Env } from '../../../config/env';
import { ScannerUnavailableError } from '../antivirus.types';
import { ClamavService } from '../clamav.service';

const clientOf = (port?: number) =>
  new ClamavService({
    get: (name: keyof Env) =>
      name === 'CLAMAV_HOST' ? port && '127.0.0.1' : port,
  } as unknown as ConfigService<Env, true>);

/** The file inside an INSTREAM request, or null while it is incomplete. */
function decode(raw: Buffer): Buffer | null {
  const command = 'zINSTREAM\0';
  if (raw.length < command.length) return null;
  expect(raw.subarray(0, command.length).toString()).toBe(command);
  const parts: Buffer[] = [];
  let at = command.length;
  while (at + 4 <= raw.length) {
    const size = raw.readUInt32BE(at);
    if (size === 0) return Buffer.concat(parts);
    parts.push(raw.subarray(at + 4, at + 4 + size));
    at += 4 + size;
  }
  return null;
}

describe('ClamavService', () => {
  let server: Server | undefined;
  let received: Buffer | null = null;
  const sockets = new Set<Socket>();

  /** A clamd that reads the whole file, then reacts. */
  async function clamd(react: (socket: Socket) => void): Promise<number> {
    received = null;
    const created = createServer((socket) => {
      sockets.add(socket);
      const chunks: Buffer[] = [];
      socket.on('error', () => undefined);
      socket.on('data', (data: Buffer) => {
        chunks.push(data);
        received = decode(Buffer.concat(chunks));
        if (received) react(socket);
      });
    });
    server = created;
    await new Promise<void>((done) => created.listen(0, '127.0.0.1', done));
    return (created.address() as AddressInfo).port;
  }

  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise<void>((done) =>
      server ? server.close(() => done()) : done(),
    );
    server = undefined;
  });

  it('sends the whole file in length-prefixed chunks and reads a clean answer', async () => {
    const port = await clamd((socket) => {
      // The answer may arrive in pieces.
      socket.write('stream: ');
      setTimeout(() => socket.end('OK\0'), 10);
    });
    const body = Buffer.alloc(200_000, 'stuhub');
    await expect(clientOf(port).scan(Readable.from([body]))).resolves.toEqual({
      clean: true,
    });
    expect(received?.equals(body)).toBe(true);
  });

  it('returns the name of the virus', async () => {
    const port = await clamd((socket) =>
      socket.end('stream: Eicar-Test-Signature FOUND\0'),
    );
    await expect(
      clientOf(port).scan(Readable.from([Buffer.from('x')])),
    ).resolves.toEqual({ clean: false, signature: 'Eicar-Test-Signature' });
  });

  it.each([
    ['an error', 'INSTREAM size limit exceeded. ERROR\0'],
    ['an unknown answer', 'hello\0'],
    ['a cut-off answer', 'stream: OK'],
    ['no answer', ''],
  ])('never calls a file clean after %s', async (_, answer) => {
    const port = await clamd((socket) => socket.end(answer));
    await expect(
      clientOf(port).scan(Readable.from([Buffer.from('x')])),
    ).rejects.toBeInstanceOf(ScannerUnavailableError);
  });

  it('gives up when clamd stays silent', async () => {
    const port = await clamd(() => undefined);
    const client = clientOf(port);
    await expect(
      client.scan(Readable.from([Buffer.from('x')]), 100),
    ).rejects.toThrow('idle timeout');
  });

  it('fails when clamd cannot be reached or is not configured', async () => {
    const port = await clamd(() => undefined);
    await new Promise<void>((done) => server?.close(() => done()));
    server = undefined;
    await expect(
      clientOf(port).scan(Readable.from([Buffer.from('x')])),
    ).rejects.toBeInstanceOf(ScannerUnavailableError);
    expect(clientOf().isConfigured).toBe(false);
    await expect(clientOf().scan(Readable.from([]))).rejects.toThrow(
      'not configured',
    );
  });

  it('passes on an error of the file stream', async () => {
    const port = await clamd((socket) => socket.end('stream: OK\0'));
    const broken = new Readable({
      read() {
        this.destroy(new Error('connection reset'));
      },
    });
    await expect(clientOf(port).scan(broken)).rejects.toThrow(
      'connection reset',
    );
  });
});
