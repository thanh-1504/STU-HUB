import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { ClamavService } from '../src/core/antivirus/clamav.service';
import { JobsService } from '../src/core/jobs/jobs.service';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { StorageService } from '../src/core/storage/storage.service';
import { PrismaClient } from '../src/generated/prisma/client';
import type { UserRole } from '../src/generated/prisma/enums';
import { FakeJobs } from './fake-jobs';
import { FakeScanner } from './fake-scanner';
import { FakeStorage } from './fake-storage';
import { testFiles } from './test-files';

const PASSWORD = 'matkhau1!';
const MB = 1024 * 1024;
const HOUR = 60 * 60 * 1000;
const MALWARE_REASON = 'File có mã độc hoặc không quét được';

interface Account {
  id: string;
  token: string;
}
interface Image {
  id: string;
  scanStatus?: string;
  url: string | null;
  expiresAt: string | null;
}
interface Item {
  id: string;
  status: string;
  contentMd: string;
  images: Image[];
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Images in solutions (e2e)', () => {
  let app: NestExpressApplication;
  const storage = new FakeStorage();
  const scanner = new FakeScanner();
  const jobs = new FakeJobs();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID().slice(0, 8);
  const emails: string[] = [];
  let facultyId: string;
  let subjectId: string;
  let student: Account;
  let moderator: Account;
  let examId: string;

  const http = () => request(app.getHttpServer());
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    account?: Account,
    body?: object,
  ) => {
    const req = http()[method](`/api/v1${path}`);
    if (account) void req.auth(account.token, { type: 'bearer' });
    return body ? req.send(body) : req;
  };
  async function expectError(
    pending: PromiseLike<request.Response>,
    status: number,
    code: string,
    details?: unknown,
  ) {
    const res = await pending;
    expect([res.status, res.body]).toMatchObject([
      status,
      { success: false, error: { code, ...(details ? { details } : {}) } },
    ]);
  }

  async function newAccount(role: UserRole = 'USER'): Promise<Account> {
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: `${role} ${key}`,
        role,
        emailVerifiedAt: new Date(),
      },
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      id: user.id,
      token: dataOf<{ accessToken: string }>(res).accessToken,
    };
  }

  const askLinks = (account: Account, files: object[]) =>
    send('post', '/uploads', account, { purpose: 'SOLUTION_IMAGE', files });

  /** What the browser leaves in staging, without spending the hourly link limit. */
  function stage(body: Buffer = testFiles.png(), account = student) {
    const uploadId = randomUUID();
    storage.objects.set(`staging/${account.id}/${uploadId}`, body);
    return { uploadId };
  }
  const infected = () =>
    Buffer.concat([testFiles.png(), Buffer.from(FakeScanner.MARK)]);

  const post = (account: Account, images?: object[]) =>
    send('post', `/resources/${examId}/solutions`, account, {
      contentMd: 'Bài giải',
      images,
    });
  const edit = (id: string, body: object, account = student) =>
    send('patch', `/solutions/${id}`, account, body);
  const scan = (solutionId: string) =>
    jobs.run('process-solution', { solutionId });

  /** Written like the API does, but without its limit of 10 solutions an hour. */
  async function seed(
    bodies: Buffer[] = [testFiles.png()],
    options: { scanned?: boolean; createdAt?: Date } = {},
  ) {
    const id = randomUUID();
    const createdAt = options.createdAt ?? new Date();
    await prisma.solution.create({
      data: {
        id,
        resourceId: examId,
        authorId: student.id,
        contentMd: 'Bài giải',
        createdAt,
        reviews: { create: { createdAt } },
        images: {
          create: bodies.map((body, position) => {
            const r2Key = `solutions/${id}/${randomUUID()}`;
            storage.objects.set(r2Key, body);
            return {
              r2Key,
              mimeType: 'image/png',
              sizeBytes: BigInt(body.length),
              sha256: 'x',
              position,
              createdAt,
            };
          }),
        },
      },
    });
    if (options.scanned !== false) await scan(id);
    return id;
  }

  const rowOf = (id: string) =>
    prisma.solution.findUniqueOrThrow({
      where: { id },
      include: {
        reviews: { orderBy: { createdAt: 'asc' } },
        images: { orderBy: { position: 'asc' } },
      },
    });
  const imageIds = async (id: string) =>
    (await rowOf(id)).images.map((image) => image.id);
  /** The objects of a solution are exactly those its rows point to. */
  async function expectNoLeftovers(id: string) {
    const { images } = await rowOf(id);
    expect(storage.keysUnder(`solutions/${id}/`).sort()).toEqual(
      images.map((image) => image.r2Key).sort(),
    );
  }
  async function approve(id: string) {
    const { updatedAt } = await rowOf(id);
    return send('post', `/mod/solutions/${id}/approve`, moderator, {
      updatedAt: updatedAt.toISOString(),
    });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .overrideProvider(ClamavService)
      .useValue(scanner)
      .overrideProvider(JobsService)
      .useValue(jobs)
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();

    const faculty = await prisma.faculty.create({
      data: { code: `SI-${key}`, name: 'Test SI', slug: `si-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: {
        facultyId,
        code: `S2-${key}`.toUpperCase(),
        name: 'Môn S2',
        slug: 'mon-s2',
        kind: 'BOTH',
      },
    });
    subjectId = subject.id;
    [student, moderator] = await Promise.all([
      newAccount(),
      newAccount('MODERATOR'),
    ]);
    const exam = await prisma.resource.create({
      data: {
        type: 'EXAM',
        subjectId,
        title: 'Đề có ảnh',
        academicYear: 2024,
        status: 'APPROVED',
      },
    });
    examId = exam.id;
  });

  afterEach(() => {
    scanner.down = false;
    scanner.isConfigured = true;
    scanner.beforeAnswer = undefined;
    storage.failReads = false;
  });

  afterAll(async () => {
    await app.close();
    await prisma.resource.deleteMany({ where: { subjectId } });
    await prisma.subject.deleteMany({ where: { facultyId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('POST /uploads for images', () => {
    const png = { name: 'bai.png', mimeType: 'image/png', sizeBytes: 10 * MB };

    it('signs up to 5 images of 10 MB', async () => {
      const res = await askLinks(student, Array<object>(5).fill(png)).expect(
        201,
      );
      expect(dataOf<object[]>(res)).toHaveLength(5);
    });

    it('refuses more, larger and other files', async () => {
      const ask = (files: object[]) => askLinks(student, files);
      await expectError(
        ask(Array<object>(6).fill(png)),
        400,
        'TOO_MANY_FILES',
        {
          maxFiles: 5,
        },
      );
      await expectError(
        ask([{ ...png, sizeBytes: 10 * MB + 1 }]),
        400,
        'FILE_TOO_LARGE',
        { maxBytes: 10 * MB },
      );
      for (const [name, mimeType] of [
        ['de.pdf', 'application/pdf'],
        ['anh.svg', 'image/svg+xml'],
        ['anh.gif', 'image/gif'],
        ['anh.png', 'image/jpeg'],
      ]) {
        await expectError(
          ask([{ ...png, name, mimeType }]),
          400,
          'INVALID_FILE_TYPE',
        );
      }
    });
  });

  describe('POST /resources/:id/solutions with images', () => {
    it('stores checked copies in order and queues one scan', async () => {
      const bodies = [testFiles.jpeg(), testFiles.png()];
      const uploads = bodies.map((body) => stage(body));
      const from = jobs.sent.length;
      const res = await post(student, uploads).expect(201);
      const { id, images } = dataOf<Item>(res);
      expect(images).toEqual(
        images.map((image) => ({
          id: image.id,
          scanStatus: 'PENDING',
          url: null,
          expiresAt: null,
        })),
      );
      const row = await rowOf(id);
      expect(row.images.map((image) => image.id)).toEqual(
        images.map((image) => image.id),
      );
      expect(row.images.map((image) => image.mimeType)).toEqual([
        'image/jpeg',
        'image/png',
      ]);
      row.images.forEach((image, i) => {
        expect(storage.objects.get(image.r2Key)).toEqual(bodies[i]);
        expect(image.sizeBytes).toBe(BigInt(bodies[i].length));
      });
      expect(row.reviews).toHaveLength(1);
      await expectNoLeftovers(id);
      for (const { uploadId } of uploads) {
        expect(storage.objects.has(`staging/${student.id}/${uploadId}`)).toBe(
          false,
        );
      }
      expect(jobs.sent.slice(from)).toEqual([
        {
          name: 'process-solution',
          data: { solutionId: id },
          options: { singletonKey: id },
        },
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/r2Key|sha256|solutions\//);
    });

    it('queues nothing for text alone', async () => {
      const from = jobs.sent.length;
      const res = await post(await newAccount()).expect(201);
      expect(dataOf<Item>(res).images).toEqual([]);
      expect(jobs.sent).toHaveLength(from);
    });

    it('refuses bad images and leaves nothing behind', async () => {
      const author = await newAccount();
      const objects = () => storage.keysUnder('solutions/').length;
      const before = objects();
      const good = () => stage(testFiles.png(), author);
      const refuse = (images: object[], code: string) =>
        expectError(post(author, images), 400, code);

      await refuse(
        Array.from({ length: 6 }, () => good()),
        'TOO_MANY_FILES',
      );
      await refuse(
        [good(), stage(testFiles.pdf(), author)],
        'INVALID_FILE_TYPE',
      );
      await refuse([stage(testFiles.exe(), author)], 'INVALID_FILE_TYPE');
      const large = good();
      const largeKey = `staging/${author.id}/${large.uploadId}`;
      storage.fakeSizes.set(largeKey, 10 * MB + 1);
      await refuse([large], 'FILE_TOO_LARGE');
      await refuse([stage(testFiles.png(), student)], 'UPLOAD_NOT_FOUND');
      const twice = good();
      await refuse([twice, twice], 'VALIDATION_FAILED');
      await refuse([{ imageId: randomUUID() }], 'VALIDATION_FAILED');
      storage.failReads = true;
      await expectError(post(author, [good()]), 502, 'STORAGE_ERROR');

      expect(objects()).toBe(before);
      expect(
        await prisma.solution.count({ where: { authorId: author.id } }),
      ).toBe(0);
    });
  });

  describe('reading', () => {
    it('gives 15-minute links to clean images only', async () => {
      const id = await seed([testFiles.png(), testFiles.png()], {
        scanned: false,
      });
      const staff = async () =>
        dataOf<Item>(await send('get', `/mod/solutions/${id}`, moderator));
      const mine = async () =>
        dataOf<Item[]>(
          await send('get', '/me/solutions?pageSize=50', student),
        ).find((item) => item.id === id);
      for (const seen of [await staff(), await mine()]) {
        expect(seen?.images).toMatchObject([
          { scanStatus: 'PENDING', url: null, expiresAt: null },
          { scanStatus: 'PENDING', url: null, expiresAt: null },
        ]);
      }
      await scan(id);
      for (const seen of [await staff(), await mine()]) {
        expect(seen?.images).toMatchObject([
          { scanStatus: 'CLEAN', url: expect.any(String) as unknown },
          { scanStatus: 'CLEAN', url: expect.any(String) as unknown },
        ]);
      }

      expect((await approve(id)).status).toBe(200);
      const ids = await imageIds(id);
      const detail = await send('get', `/solutions/${id}`).expect(200);
      const list = await send('get', `/resources/${examId}/solutions`);
      const listed = dataOf<Item[]>(list).find((item) => item.id === id);
      for (const images of [dataOf<Item>(detail).images, listed?.images]) {
        expect(images).toEqual(
          ids.map((imageId) => ({
            id: imageId,
            url: expect.stringContaining('https://') as unknown,
            expiresAt: expect.any(String) as unknown,
          })),
        );
        const left = Date.parse(images?.[0].expiresAt ?? '') - Date.now();
        expect(left).toBeGreaterThan(14 * 60 * 1000);
        expect(left).toBeLessThanOrEqual(15 * 60 * 1000);
      }
      expect(storage.downloads.at(-1)?.options).toMatchObject({
        disposition: 'inline',
        contentType: 'image/png',
        expiresInSec: 900,
      });
    });
  });

  describe('PATCH /solutions/:id with images', () => {
    it('keeps, reorders, adds and drops; only new images are scanned', async () => {
      const id = await seed([
        testFiles.png(),
        testFiles.png(),
        testFiles.png(),
      ]);
      const [a, b, c] = await imageIds(id);
      const res = await edit(id, {
        images: [{ imageId: c }, stage(testFiles.jpeg()), { imageId: a }],
      }).expect(200);
      const item = dataOf<Item>(res);
      expect(item).toMatchObject({ status: 'PENDING', contentMd: 'Bài giải' });
      expect(item.images.map((image) => image.scanStatus)).toEqual([
        'CLEAN',
        'PENDING',
        'CLEAN',
      ]);
      const ids = await imageIds(id);
      expect([ids[0], ids[2]]).toEqual([c, a]);
      expect(ids).not.toContain(b);
      expect((await rowOf(id)).images.map((i) => i.position)).toEqual([
        0, 1, 2,
      ]);
      await expectNoLeftovers(id);

      const scans = scanner.scans;
      await scan(id);
      expect(scanner.scans).toBe(scans + 1);
    });

    it('leaves images alone without a list, and removes all with []', async () => {
      const id = await seed([testFiles.png(), testFiles.png()]);
      const before = await imageIds(id);
      const from = jobs.sent.length;
      await edit(id, { contentMd: 'Mới' }).expect(200);
      expect(await imageIds(id)).toEqual(before);
      expect(jobs.sent).toHaveLength(from); // everything is clean already
      await edit(id, { images: [] }).expect(200);
      expect(await rowOf(id)).toMatchObject({ contentMd: 'Mới', images: [] });
      await expectNoLeftovers(id);
    });

    it('hides an approved solution when only its images change', async () => {
      const id = await seed([testFiles.png(), testFiles.png()]);
      expect((await approve(id)).status).toBe(200);
      const [a, b] = await imageIds(id);
      const images = [{ imageId: b }, { imageId: a }];
      await edit(id, { images }).expect(200);
      await expectError(send('get', `/solutions/${id}`), 404, 'NOT_FOUND');
      expect((await rowOf(id)).reviews).toHaveLength(2);
    });

    it('refuses bad lists and changes nothing', async () => {
      const id = await seed([testFiles.png(), testFiles.png()]);
      const [a] = await imageIds(id);
      const [foreign] = await imageIds(await seed());
      const refuse = (body: object, code: string) =>
        expectError(edit(id, body), 400, code);
      await refuse({}, 'VALIDATION_FAILED');
      await refuse({ images: [{ imageId: foreign }] }, 'VALIDATION_FAILED');
      await refuse(
        { images: [{ imageId: a }, { imageId: a }] },
        'VALIDATION_FAILED',
      );
      await refuse(
        { images: [{ imageId: a, uploadId: randomUUID() }] },
        'VALIDATION_FAILED',
      );
      await refuse(
        {
          images: [{ imageId: a }, ...Array.from({ length: 5 }, () => stage())],
        },
        'TOO_MANY_FILES',
      );
      await refuse(
        { images: [stage(), stage(testFiles.pdf())] },
        'INVALID_FILE_TYPE',
      );
      const row = await rowOf(id);
      expect(row.images).toHaveLength(2);
      await expectNoLeftovers(id);
    });

    it('does no work on R2 once the 10 edits of the day are used', async () => {
      const id = await seed([]);
      for (let i = 0; i < 10; i++) {
        await edit(id, { contentMd: `${i}` }).expect(200);
      }
      const reads = storage.reads.length;
      await expectError(edit(id, { images: [stage()] }), 429, 'RATE_LIMITED');
      expect(storage.reads).toHaveLength(reads);
    });

    it('keeps rows and objects together when two edits arrive at once', async () => {
      for (let round = 0; round < 5; round++) {
        const id = await seed([testFiles.png(), testFiles.png()]);
        const [a, b] = await imageIds(id);
        const results = await Promise.all([
          edit(id, { images: [{ imageId: a }, stage()] }),
          edit(id, { images: [{ imageId: b }, stage()] }),
        ]);
        // The slower one keeps an image that is gone by then.
        expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
        expect((await rowOf(id)).images).toHaveLength(2);
        await expectNoLeftovers(id);
      }
    });
  });

  describe('DELETE /solutions/:id', () => {
    it('deletes the images of an unpublished solution, keeps those of a hidden one', async () => {
      const waiting = await seed();
      await send('delete', `/solutions/${waiting}`, student).expect(200);
      expect(storage.keysUnder(`solutions/${waiting}/`)).toEqual([]);

      const published = await seed();
      expect((await approve(published)).status).toBe(200);
      await send('delete', `/solutions/${published}`, student).expect(200);
      expect(storage.keysUnder(`solutions/${published}/`)).toHaveLength(1);
    });
  });

  describe('virus scan', () => {
    it('rejects an infected solution until the image is replaced', async () => {
      const id = await seed([testFiles.png(), infected()]);
      const [clean, bad] = await imageIds(id);
      const row = await rowOf(id);
      expect(row).toMatchObject({
        status: 'REJECTED',
        reviews: [
          { decision: 'REJECTED', reviewerId: null, reason: MALWARE_REASON },
        ],
        images: [{ scanStatus: 'CLEAN' }, { scanStatus: 'INFECTED' }],
      });
      const mine = await send('get', '/me/solutions?status=REJECTED', student);
      expect(dataOf<Item[]>(mine).find((i) => i.id === id)).toMatchObject({
        rejectionReason: MALWARE_REASON,
        images: [{}, { scanStatus: 'INFECTED', url: null }],
      });

      const keep = { images: [{ imageId: clean }, { imageId: bad }] };
      await expectError(edit(id, keep), 409, 'SCAN_NOT_CLEAN');
      const text = { contentMd: 'Chỉ sửa chữ' };
      await expectError(edit(id, text), 409, 'SCAN_NOT_CLEAN');
      await edit(id, { images: [{ imageId: clean }, stage()] }).expect(200);
      await scan(id);
      expect((await approve(id)).status).toBe(200);
      await expectNoLeftovers(id);
    });

    it('does not reject an edit that replaced the infected image during the scan', async () => {
      const id = await seed([infected()], { scanned: false });
      scanner.beforeAnswer = async () => {
        scanner.beforeAnswer = undefined;
        await edit(id, { images: [stage()] }).expect(200);
      };
      await scan(id);
      expect(await rowOf(id)).toMatchObject({
        status: 'PENDING',
        reviews: [{ decision: null }],
        images: [{ scanStatus: 'PENDING' }],
      });
      await scan(id);
      expect((await approve(id)).status).toBe(200);
    });

    it('waits for an edit in progress before it rejects', async () => {
      const id = await seed([infected()], { scanned: false });
      let job: Promise<void> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.solution.update({
          where: { id },
          data: { contentMd: 'Đang sửa' },
        });
        job = scan(id);
        await new Promise((resolve) => setTimeout(resolve, 500));
        await tx.solutionImage.deleteMany({ where: { solutionId: id } });
      });
      await job;
      expect((await rowOf(id)).status).toBe('PENDING');
    });

    it('skips an image that is dropped or deleted before it is read', async () => {
      const id = await seed([testFiles.png(), testFiles.png()], {
        scanned: false,
      });
      const [a] = await imageIds(id);
      scanner.beforeAnswer = async () => {
        scanner.beforeAnswer = undefined;
        await edit(id, { images: [{ imageId: a }] }).expect(200);
      };
      await scan(id);
      expect((await rowOf(id)).images).toMatchObject([{ scanStatus: 'CLEAN' }]);
      await scan(randomUUID()); // a deleted solution
    });

    it('stays PENDING while ClamAV is down or missing', async () => {
      const id = await seed([testFiles.png()], { scanned: false });
      scanner.down = true;
      await expect(scan(id)).rejects.toThrow();
      scanner.isConfigured = false;
      await scan(id);
      expect((await rowOf(id)).images).toMatchObject([
        { scanStatus: 'PENDING' },
      ]);
    });
  });

  describe('moderation', () => {
    it('shows the images in the queue and approves only clean ones', async () => {
      const id = await seed([testFiles.png(), testFiles.png()], {
        scanned: false,
        // First in the queue, whatever other suites left behind.
        createdAt: new Date(Date.now() - 1000 * HOUR),
      });
      const queued = async () => {
        const res = await send(
          'get',
          '/mod/queue?targetType=SOLUTION&pageSize=50',
          moderator,
        ).expect(200);
        return dataOf<{ solution: { id: string } }[]>(res).find(
          (item) => item.solution.id === id,
        )?.solution;
      };
      expect(await queued()).toMatchObject({
        imageCount: 2,
        scanStatus: 'PENDING',
      });
      await expectError(approve(id), 409, 'SCAN_NOT_CLEAN');
      await scan(id);
      expect(await queued()).toMatchObject({ scanStatus: 'CLEAN' });
      expect((await approve(id)).status).toBe(200);
    });

    it('refuses the version read before the images could be opened', async () => {
      const id = await seed([testFiles.png()], { scanned: false });
      const res = await send('get', `/mod/solutions/${id}`, moderator);
      const seen = dataOf<Item & { updatedAt: string }>(res);
      expect(seen.images[0].url).toBeNull();
      await scan(id);
      await expectError(
        send('post', `/mod/solutions/${id}/approve`, moderator, {
          updatedAt: seen.updatedAt,
        }),
        409,
        'INVALID_STATE',
      );
      expect((await approve(id)).status).toBe(200);
    });

    it('refuses the version before a change of the images alone', async () => {
      const id = await seed([testFiles.png(), testFiles.png()]);
      const seen = (await rowOf(id)).updatedAt.toISOString();
      const [a] = await imageIds(id);
      await edit(id, { images: [{ imageId: a }] }).expect(200);
      await expectError(
        send('post', `/mod/solutions/${id}/approve`, moderator, {
          updatedAt: seen,
        }),
        409,
        'INVALID_STATE',
      );
    });
  });

  describe('scheduled jobs', () => {
    it('queues only scans that waited over 15 minutes', async () => {
      const createdAt = new Date(Date.now() - 16 * 60 * 1000);
      const stuck = await seed([testFiles.png(), testFiles.png()], {
        scanned: false,
        createdAt,
      });
      const unrejected = await seed([], { createdAt });
      await prisma.solutionImage.create({
        data: {
          solutionId: unrejected,
          r2Key: `solutions/${unrejected}/${randomUUID()}`,
          mimeType: 'image/png',
          sizeBytes: 1n,
          sha256: 'x',
          position: 0,
          scanStatus: 'INFECTED',
          createdAt,
        },
      });
      const fresh = await seed([testFiles.png()], { scanned: false });
      const from = jobs.sent.length;
      await jobs.run('recover-solution-scans');
      const ids = jobs.sent
        .slice(from)
        .map((job) => (job.data as { solutionId: string }).solutionId);
      expect(ids.filter((id) => id === stuck)).toHaveLength(1);
      expect(ids).toContain(unrejected);
      expect(ids).not.toContain(fresh);
      await scan(unrejected);
      expect((await rowOf(unrejected)).status).toBe('REJECTED');
    });

    it('deletes old images without a row, with the same safety stop', async () => {
      const old = new Date(Date.now() - 8 * 24 * HOUR);
      const id = await seed();
      const used = (await rowOf(id)).images[0].r2Key;
      const orphan = `solutions/${randomUUID()}/${randomUUID()}`;
      const young = `solutions/${randomUUID()}/${randomUUID()}`;
      const resource = `resources/${randomUUID()}/a.pdf`;
      for (const name of [orphan, young, resource]) {
        storage.objects.set(name, Buffer.from('x'));
      }
      for (const name of [used, orphan, resource]) {
        storage.modified.set(name, old);
      }
      await jobs.run('clean-orphan-solution-images');
      expect(storage.objects.has(orphan)).toBe(false);
      for (const name of [used, young, resource]) {
        expect(storage.objects.has(name)).toBe(true);
      }

      const many = Array.from(
        { length: 30 },
        () => `solutions/${randomUUID()}/${randomUUID()}`,
      );
      for (const name of many) {
        storage.objects.set(name, Buffer.from('x'));
        storage.modified.set(name, old);
      }
      await jobs.run('clean-orphan-solution-images');
      expect(many.every((name) => storage.objects.has(name))).toBe(true);
    });
  });
});
