import { ConfigService } from '@nestjs/config';
import { config } from 'dotenv';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:https';
import { R2_VARIABLES, validateEnv, type Env } from '../src/config/env';
import { StorageService } from '../src/core/storage/storage.service';

// Checks the real R2 bucket through the app's own StorageService: npm run r2:check.
// Never prints keys or signed URLs.

const TYPE = 'application/pdf';
const SIZE = 64 * 1024;
const FOREIGN_ORIGIN = 'https://not-stuhub.example';

const sha256 = (data: Buffer) =>
  createHash('sha256').update(data).digest('hex');

function expectThat(ok: boolean, problem: string) {
  if (!ok) throw new Error(problem);
}

async function put(url: string, body: Buffer, type: string): Promise<number> {
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': type },
    body: new Uint8Array(body),
  });
  await response.arrayBuffer();
  return response.status;
}

/** The question a browser asks before it sends the PUT. */
function preflight(
  url: string,
  origin: string,
): Promise<{ status: number; allowed: string | undefined }> {
  return new Promise((resolve, reject) => {
    request(
      url,
      {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': 'content-type',
        },
      },
      (response) => {
        response.resume();
        resolve({
          status: response.statusCode ?? 0,
          allowed: response.headers['access-control-allow-origin'],
        });
      },
    )
      .on('error', reject)
      .end();
  });
}

async function main() {
  config({ quiet: true });
  const env = validateEnv(process.env);
  if (env.NODE_ENV === 'production') {
    throw new Error('r2:check does not run with NODE_ENV=production');
  }
  if (R2_VARIABLES.some((name) => !env[name])) {
    throw new Error('The R2_* variables are empty in .env');
  }

  const storage = new StorageService(new ConfigService<Env, true>(env));
  // Under staging/, so the lifecycle rule removes leftovers of a crashed run.
  const prefix = `staging/r2-check/${randomUUID()}`;
  const original = `${prefix}/original`;
  const copied = `${prefix}/copy`;
  const refused = `${prefix}/refused`;
  const body = randomBytes(SIZE);
  const sign = (key: string) =>
    storage.createUploadUrl(key, {
      contentType: TYPE,
      sizeBytes: SIZE,
      expiresInSec: 300,
    });

  let failures = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
      console.log(`PASS  ${name}`);
    } catch (error) {
      failures++;
      const reason = error instanceof Error ? error.message : 'unknown error';
      console.log(`FAIL  ${name}: ${reason}`);
    }
  };

  try {
    await check('1. PUT with the declared type and size', async () => {
      const status = await put(await sign(original), body, TYPE);
      expectThat(status === 200, `status ${status}`);
    });
    await check('2. PUT with another type is refused', async () => {
      const status = await put(await sign(refused), body, 'text/html');
      expectThat(status === 403, `status ${status}`);
    });
    await check('3. PUT with another size is refused', async () => {
      const larger = randomBytes(SIZE + 1);
      const status = await put(await sign(refused), larger, TYPE);
      expectThat(status === 403, `status ${status}`);
    });
    await check('4. getSize of a real and a missing object', async () => {
      const size = await storage.getSize(original);
      expectThat(size === SIZE, `size ${size}`);
      const missing = await storage.getSize(`${prefix}/missing`);
      expectThat(missing === null, `missing object has size ${missing}`);
    });
    await check('5. copy, then read the same bytes', async () => {
      expectThat(await storage.copy(original, copied), 'nothing was copied');
      const chunks: Buffer[] = [];
      const { stream, sizeBytes } = await storage.openRead(copied);
      expectThat(sizeBytes === SIZE, `announced size ${sizeBytes}`);
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        chunks.push(chunk);
      }
      const same = sha256(Buffer.concat(chunks)) === sha256(body);
      expectThat(same, 'the content differs');
    });
    await check('5b. download link: type, name and content', async () => {
      const url = await storage.createDownloadUrl(copied, {
        disposition: 'attachment',
        fileName: 'Đề thi.pdf',
        contentType: TYPE,
        expiresInSec: 60,
      });
      const response = await fetch(url);
      const data = Buffer.from(await response.arrayBuffer());
      expectThat(response.status === 200, `status ${response.status}`);
      expectThat(sha256(data) === sha256(body), 'the content differs');
      const type = response.headers.get('content-type');
      expectThat(type === TYPE, `type ${type}`);
      const disposition = response.headers.get('content-disposition') ?? '';
      expectThat(
        disposition.includes(encodeURIComponent('Đề thi.pdf')),
        'the file name is missing',
      );
    });
    await check('5c. list a prefix, with a limit', async () => {
      const all = await storage.list(`${prefix}/`, 10);
      const keys = all.map((object) => object.key).sort();
      expectThat(
        keys.join() === [original, copied].sort().join(),
        `${keys.length} objects listed`,
      );
      const one = await storage.list(`${prefix}/`, 1);
      expectThat(one.length === 1, `limit ignored: ${one.length}`);
    });
    await check('6. GET without a signature is refused', async () => {
      const url = new URL(await sign(original));
      url.search = '';
      const response = await fetch(url);
      await response.arrayBuffer();
      const { status } = response;
      expectThat([400, 401, 403].includes(status), `status ${status}`);
    });
    await check('7. CORS allows only FRONTEND_ORIGIN', async () => {
      const url = await sign(original);
      const own = await preflight(url, env.FRONTEND_ORIGIN);
      expectThat(
        own.status < 300 && own.allowed === env.FRONTEND_ORIGIN,
        `FRONTEND_ORIGIN is not allowed (status ${own.status})`,
      );
      const foreign = await preflight(url, FOREIGN_ORIGIN);
      expectThat(
        foreign.allowed !== '*' && foreign.allowed !== FOREIGN_ORIGIN,
        'a foreign origin is allowed',
      );
    });
    await check('8. delete two objects', async () => {
      // Without this, deleting objects that never existed would pass.
      for (const key of [original, copied]) {
        const before = await storage.getSize(key);
        expectThat(
          before !== null,
          'nothing to delete: an earlier check failed',
        );
      }
      await storage.delete([original, copied]);
      for (const key of [original, copied]) {
        const after = await storage.getSize(key);
        expectThat(after === null, 'an object is still there');
      }
    });
    await check('9. copy of a missing object answers false', async () => {
      const found = await storage.copy(`${prefix}/missing`, copied);
      expectThat(!found, 'a missing object was copied');
    });
  } finally {
    await storage.delete([original, copied, refused]).catch(() => {
      console.log(`Clean-up failed; the lifecycle rule removes ${prefix}/`);
    });
  }

  console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
  if (failures) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
