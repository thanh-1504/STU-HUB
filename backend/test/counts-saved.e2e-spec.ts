import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { JobsService } from '../src/core/jobs/jobs.service';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { StorageService } from '../src/core/storage/storage.service';
import { PrismaClient } from '../src/generated/prisma/client';
import type { ResourceStatus } from '../src/generated/prisma/enums';
import { FakeJobs } from './fake-jobs';
import { FakeStorage } from './fake-storage';

const PASSWORD = 'matkhau1!';
const HIDDEN = ['PENDING', 'REJECTED', 'REMOVED'] as const;

interface Account {
  id: string;
  token: string;
}
interface Card {
  id: string;
  viewCount: number;
  downloadCount: number;
  hasSolution: boolean;
  savedAt?: string;
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Views, downloads and saved resources (e2e)', () => {
  let app: NestExpressApplication;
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
  let uploader: Account;
  let student: Account;
  let other: Account;

  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const send = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    account?: Account,
  ) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    return account ? req.auth(account.token, { type: 'bearer' }) : req;
  };
  async function expectError(
    pending: PromiseLike<request.Response>,
    status: number,
    code: string,
  ) {
    const res = await pending;
    expect([res.status, res.body]).toMatchObject([status, { error: { code } }]);
  }

  async function newAccount(): Promise<Account> {
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: `SV ${key}`,
        emailVerifiedAt: new Date(),
      },
    });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      id: user.id,
      token: dataOf<{ accessToken: string }>(res).accessToken,
    };
  }

  async function newResource(status: ResourceStatus = 'APPROVED') {
    const file = (i: number) => ({
      r2Key: `resources/${randomUUID()}/${i}.pdf`,
      originalName: `de ${i}.pdf`,
      mimeType: 'application/pdf',
      fileKind: 'PDF' as const,
      sizeBytes: 100n,
      sha256: randomUUID(),
      scanStatus: 'CLEAN' as const,
    });
    const row = await prisma.resource.create({
      data: {
        type: 'EXAM',
        subjectId,
        uploaderId: uploader.id,
        title: 'Đề cuối kỳ',
        academicYear: 2024,
        status,
        ...(status === 'REMOVED' && {
          removalReason: 'x',
          removedAt: new Date(),
        }),
        files: { create: [file(0), file(1)] },
      },
      include: { files: true },
    });
    return { id: row.id, files: row.files.map((f) => f.id), row };
  }
  const reload = (id: string) =>
    prisma.resource.findUniqueOrThrow({ where: { id } });
  const view = (id: string, browser: string) =>
    send('post', `/resources/${id}/view`).set('User-Agent', browser);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(new FakeStorage())
      .overrideProvider(JobsService)
      .useValue(new FakeJobs())
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();
    const faculty = await prisma.faculty.create({
      data: { code: `CS-${key}`, name: 'Khoa thử', slug: `cs-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: { facultyId, code: key, name: 'Môn', slug: key, kind: 'BOTH' },
    });
    subjectId = subject.id;
    uploader = await newAccount();
    student = await newAccount();
    other = await newAccount();
  });

  afterEach(async () => {
    await prisma.resource.deleteMany({ where: { subject: { facultyId } } });
  });

  afterAll(async () => {
    await app.close();
    await prisma.subject.deleteMany({ where: { facultyId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('POST /resources/:id/view', () => {
    it('counts each browser once, also when requests arrive together', async () => {
      const { id, row } = await newResource();
      const all = await Promise.all(
        ['A', 'A', 'A', 'B', 'C'].map((browser) => view(id, browser)),
      );
      expect(all.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
      const again = await view(id, 'A').expect(200);
      expect(dataOf(again)).toEqual({ viewCount: 3 });
      // The version a moderator approves must not move.
      expect((await reload(id)).updatedAt).toEqual(row.updatedAt);
      const detail = await send('get', `/resources/${id}`).expect(200);
      expect(dataOf<Card>(detail).viewCount).toBe(3);
    });

    it('refuses hidden, unknown and malformed ids, and counts nothing', async () => {
      for (const status of HIDDEN) {
        const { id } = await newResource(status);
        await expectError(view(id, 'A'), 404, 'NOT_FOUND');
        expect((await reload(id)).viewCount).toBe(0);
        // A refused view is not remembered.
        await prisma.resource.update({
          where: { id },
          data: { status: 'APPROVED', removalReason: null, removedAt: null },
        });
        expect(dataOf(await view(id, 'A'))).toEqual({ viewCount: 1 });
      }
      await expectError(view(randomUUID(), 'A'), 404, 'NOT_FOUND');
      await expectError(view('abc', 'A'), 400, 'VALIDATION_FAILED');
    });
  });

  describe('downloads', () => {
    it('counts people: not files, repeats or the uploader', async () => {
      const { id, files, row } = await newResource();
      const download = (account: Account, file: string) =>
        send('get', `/resources/${id}/files/${file}/download`, account);
      const all = await Promise.all([
        download(student, files[0]),
        download(student, files[1]),
        download(student, files[0]),
        download(other, files[0]),
        download(uploader, files[0]),
      ]);
      expect(all.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
      const after = await reload(id);
      expect(after.downloadCount).toBe(2);
      expect(after.updatedAt).toEqual(row.updatedAt);
      // Reading in the browser is not a download.
      await send('get', `/resources/${id}/files/${files[0]}/preview`).expect(
        200,
      );
      expect((await reload(id)).downloadCount).toBe(2);
      await expectError(
        send('get', `/resources/${id}/files/${files[0]}/download`),
        401,
        'UNAUTHENTICATED',
      );
    });

    it('counts nothing on a resource that is not public', async () => {
      const { id, files } = await newResource('PENDING');
      const path = `/resources/${id}/files/${files[0]}/download`;
      await send('get', path, uploader).expect(200);
      await expectError(send('get', path, student), 404, 'NOT_FOUND');
      expect((await reload(id)).downloadCount).toBe(0);
    });
  });

  it('shows and filters by hasSolution, approved solutions only', async () => {
    const solved = await newResource();
    const waiting = await newResource();
    for (const status of ['APPROVED', 'APPROVED', 'PENDING'] as const) {
      await prisma.solution.create({
        data: { resourceId: solved.id, status, contentMd: 'x' },
      });
    }
    for (const status of ['PENDING', 'REJECTED'] as const) {
      await prisma.solution.create({
        data: { resourceId: waiting.id, status, contentMd: 'x' },
      });
    }
    const list = async (query: string) => {
      const res = await send(
        'get',
        `/resources?subjectId=${subjectId}${query}`,
      ).expect(200);
      const { data, meta } = res.body as {
        data: Card[];
        meta: { total: number };
      };
      expect(meta.total).toBe(data.length);
      return data.map((card) => [card.id, card.hasSolution]);
    };
    expect(await list('')).toEqual([
      [waiting.id, false],
      [solved.id, true],
    ]);
    expect(await list('&hasSolution=true')).toEqual([[solved.id, true]]);
    expect(await list('&hasSolution=false')).toEqual([[waiting.id, false]]);
    await expectError(
      send('get', '/resources?hasSolution=abc'),
      400,
      'VALIDATION_FAILED',
    );
  });

  describe('saved resources', () => {
    const save = (id: string, account = student) =>
      send('put', `/resources/${id}/save`, account);
    const unsave = (id: string) =>
      send('delete', `/resources/${id}/save`, student);
    const idsOf = async (account = student) =>
      dataOf<string[]>(await send('get', '/me/saved/ids', account).expect(200));

    it('saves, lists the newest first, and unsaves; all repeatable', async () => {
      const first = await newResource();
      const second = await newResource();
      expect(dataOf(await save(first.id).expect(200))).toEqual({ saved: true });
      await save(second.id).expect(200);
      const together = await Promise.all([save(first.id), save(first.id)]);
      expect(together.map((res) => res.status)).toEqual([200, 200]);

      const res = await send('get', '/me/saved?pageSize=1', student);
      expect(res.body).toMatchObject({
        data: [{ id: second.id, title: 'Đề cuối kỳ', hasSolution: false }],
        meta: { page: 1, pageSize: 1, total: 2, totalPages: 2 },
      });
      expect(dataOf<Card[]>(res)[0].savedAt).toEqual(expect.any(String));
      expect(await idsOf()).toEqual([second.id, first.id]);
      expect(await idsOf(other)).toEqual([]);

      for (let i = 0; i < 2; i++) {
        const gone = await unsave(second.id).expect(200);
        expect(dataOf(gone)).toEqual({ saved: false });
      }
      expect(await idsOf()).toEqual([first.id]);
    });

    it('hides a removed resource, which can still be unsaved', async () => {
      const { id } = await newResource();
      await save(id).expect(200);
      await prisma.resource.update({
        where: { id },
        data: {
          status: 'REMOVED',
          removalReason: 'x',
          removedAt: new Date(),
        },
      });
      expect(await idsOf()).toEqual([]);
      const res = await send('get', '/me/saved', student).expect(200);
      expect(res.body).toMatchObject({ data: [], meta: { total: 0 } });
      await expectError(save(id), 404, 'NOT_FOUND');
      await unsave(id).expect(200);
      expect(
        await prisma.savedResource.count({ where: { userId: student.id } }),
      ).toBe(0);
    });

    it('stops at 500, also when the last places are taken together', async () => {
      const rows = Array.from({ length: 499 }, () => ({
        id: randomUUID(),
        type: 'EXAM' as const,
        subjectId,
        title: 'Đề',
        academicYear: 2024,
        status: 'APPROVED' as const,
      }));
      await prisma.resource.createMany({ data: rows });
      await prisma.savedResource.createMany({
        data: rows.map(({ id }) => ({ userId: student.id, resourceId: id })),
      });
      const more = await Promise.all([1, 2, 3].map(() => newResource()));
      const results = await Promise.all(more.map(({ id }) => save(id)));
      expect(results.map((res) => res.status).sort()).toEqual([200, 409, 409]);
      const full = results.find((res) => res.status === 409);
      expect(full?.body).toMatchObject({ error: { code: 'INVALID_STATE' } });
      // One already saved is no new one.
      await save(rows[0].id).expect(200);
      expect(await idsOf()).toHaveLength(500);
    });

    it('needs sign-in', async () => {
      const { id } = await newResource();
      for (const pending of [
        send('put', `/resources/${id}/save`),
        send('delete', `/resources/${id}/save`),
        send('get', '/me/saved'),
        send('get', '/me/saved/ids'),
      ]) {
        await expectError(pending, 401, 'UNAUTHENTICATED');
      }
    });
  });
});
