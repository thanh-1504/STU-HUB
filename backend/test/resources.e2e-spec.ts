import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { StorageService } from '../src/core/storage/storage.service';
import { PrismaClient } from '../src/generated/prisma/client';
import type { UserRole } from '../src/generated/prisma/enums';
import { FakeStorage } from './fake-storage';
import { testFiles } from './test-files';

const PASSWORD = 'matkhau1!';
const MB = 1024 * 1024;

const MIME = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;

interface Account {
  id: string;
  token: string;
}
interface LocalFile {
  name: string;
  body: Buffer;
}
interface SubmittedFile {
  uploadId: string;
  originalName: string;
}
interface OwnResource {
  id: string;
  status: string;
  title: string;
  rejectionReason: string | null;
  lecturer: { id: string; name: string } | null;
  files: { id: string; fileKind: string; originalName: string }[];
}
interface Lecturer {
  id: string;
  facultyId: string;
  name: string;
}

/** Every row hangs on faculties and accounts made here; afterAll deletes exactly those. */
describe('Uploads and resources (e2e)', () => {
  let app: NestExpressApplication;
  const storage = new FakeStorage();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID().slice(0, 8);
  const emails: string[] = [];
  let admin: Account;
  let faculty: { id: string; slug: string };
  let otherFaculty: { id: string; slug: string };
  let general: { id: string; slug: string };
  let subject: { id: string };
  let sharedSubject: { id: string };
  let lecturer: { id: string };
  let foreignLecturer: { id: string };

  const http = () => request(app.getHttpServer());
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const errorOf = (code: string) => ({ success: false, error: { code } });
  const mimeOf = (name: string) =>
    MIME[
      name.slice(name.lastIndexOf('.') + 1).toLowerCase() as keyof typeof MIME
    ] ?? 'application/octet-stream';

  async function newAccount(role: UserRole = 'USER'): Promise<Account> {
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: role,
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

  function askLinks(account: Account, files: object[], purpose = 'RESOURCE') {
    return http()
      .post('/api/v1/uploads')
      .auth(account.token, { type: 'bearer' })
      .send({ purpose, files });
  }

  /** Asks for links and "PUTs" each file, as the browser would. */
  async function upload(
    account: Account,
    files: LocalFile[],
  ): Promise<SubmittedFile[]> {
    const res = await askLinks(
      account,
      files.map((f) => ({
        name: f.name,
        mimeType: mimeOf(f.name),
        sizeBytes: f.body.length,
      })),
    ).expect(201);
    const links = dataOf<{ uploadId: string; url: string }[]>(res);
    return links.map((link, i) => {
      storage.put(link.url, files[i].body);
      return { uploadId: link.uploadId, originalName: files[i].name };
    });
  }

  const details = (files: SubmittedFile[], extra: object = {}) => ({
    type: 'EXAM',
    subjectId: subject.id,
    title: 'Đề cuối kỳ',
    academicYear: 2024,
    files,
    ...extra,
  });

  function submit(account: Account, body: object) {
    return http()
      .post('/api/v1/resources')
      .auth(account.token, { type: 'bearer' })
      .send(body);
  }

  async function submitPdf(account: Account, body = testFiles.pdf()) {
    const files = await upload(account, [{ name: 'de.pdf', body }]);
    const res = await submit(account, details(files)).expect(201);
    return dataOf<OwnResource>(res);
  }

  const send = (
    method: 'get' | 'patch' | 'delete',
    path: string,
    account: Account,
  ) => http()[method](`/api/v1${path}`).auth(account.token, { type: 'bearer' });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();

    const newFaculty = (prefix: string, isGeneral = false) =>
      prisma.faculty.create({
        data: {
          code: `${prefix}-${key}`,
          name: `Test ${prefix}`,
          slug: `${prefix.toLowerCase()}-${key}`,
          isGeneral,
        },
      });
    [faculty, otherFaculty, general] = await Promise.all([
      newFaculty('RA'),
      newFaculty('RB'),
      newFaculty('RG', true),
    ]);
    const newSubject = (facultyId: string, code: string) =>
      prisma.subject.create({
        data: {
          facultyId,
          code: `${code}-${key}`.toUpperCase(),
          name: `Môn ${code}`,
          slug: `mon-${code}`.toLowerCase(),
          kind: 'BOTH',
        },
      });
    [subject, sharedSubject] = await Promise.all([
      newSubject(faculty.id, 'R1'),
      newSubject(general.id, 'R2'),
    ]);
    [lecturer, foreignLecturer] = await Promise.all([
      prisma.lecturer.create({ data: { facultyId: faculty.id, name: 'GV A' } }),
      prisma.lecturer.create({
        data: { facultyId: otherFaculty.id, name: 'GV B' },
      }),
    ]);
    admin = await newAccount('ADMIN');
  });

  afterAll(async () => {
    await app.close();
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    const facultyIds = [faculty, otherFaculty, general].map((f) => f.id);
    await prisma.resource.deleteMany({
      where: { uploaderId: { in: users.map((u) => u.id) } },
    });
    await prisma.lecturer.deleteMany({
      where: { facultyId: { in: facultyIds } },
    });
    await prisma.subject.deleteMany({
      where: { facultyId: { in: facultyIds } },
    });
    await prisma.faculty.deleteMany({ where: { id: { in: facultyIds } } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('POST /uploads', () => {
    const pdf = { name: 'de.pdf', mimeType: MIME.pdf, sizeBytes: 1000 };

    it('refuses guests', async () => {
      const res = await http()
        .post('/api/v1/uploads')
        .send({ purpose: 'RESOURCE', files: [pdf] })
        .expect(401);
      expect(res.body).toMatchObject(errorOf('UNAUTHENTICATED'));
    });

    it('signs one staging link per file, in order, for 15 minutes', async () => {
      const user = await newAccount();
      const zip = { name: 'lab.zip', mimeType: 'application/x-zip-compressed' };
      const before = Date.now();
      const res = await askLinks(user, [
        pdf,
        { ...zip, sizeBytes: 50 * MB },
      ]).expect(201);

      const links = dataOf<{ uploadId: string; expiresAt: string }[]>(res);
      expect(links).toHaveLength(2);
      const expires = new Date(links[0].expiresAt).getTime() - before;
      expect(expires).toBeGreaterThan(14 * 60 * 1000);
      expect(expires).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
      expect(storage.signed.slice(-2)).toEqual([
        {
          key: `staging/${user.id}/${links[0].uploadId}`,
          options: {
            contentType: MIME.pdf,
            sizeBytes: 1000,
            expiresInSec: 900,
          },
        },
        expect.objectContaining({
          key: `staging/${user.id}/${links[1].uploadId}`,
        }),
      ]);
    });

    it.each([
      ['11 files', Array(11).fill(pdf), 'TOO_MANY_FILES', { maxFiles: 10 }],
      [
        'a file over 50 MB',
        [{ ...pdf, sizeBytes: 50 * MB + 1 }],
        'FILE_TOO_LARGE',
        { maxBytes: 50 * MB },
      ],
      [
        'a program',
        [{ name: 'x.exe', mimeType: 'application/x-msdownload', sizeBytes: 9 }],
        'INVALID_FILE_TYPE',
        undefined,
      ],
      [
        'a type that does not match the name',
        [{ ...pdf, name: 'de.docx' }],
        'INVALID_FILE_TYPE',
        undefined,
      ],
    ])('refuses %s', async (_, files, code, extra) => {
      const res = await askLinks(admin, files as object[]).expect(400);
      expect(res.body).toMatchObject(errorOf(code));
      expect(
        (res.body as { error: { details?: object } }).error.details,
      ).toEqual(extra);
    });

    it('refuses unknown purposes and empty lists', async () => {
      await askLinks(admin, [pdf], 'AVATAR').expect(400);
      await askLinks(admin, []).expect(400);
    });

    it('allows 30 requests an hour per user', async () => {
      const user = await newAccount();
      for (let i = 0; i < 30; i++) await askLinks(user, []).expect(400);
      const res = await askLinks(user, []).expect(429);
      expect(res.body).toMatchObject(errorOf('RATE_LIMITED'));
      // Another user is not affected.
      await askLinks(await newAccount(), []).expect(400);
    });
  });

  describe('POST /resources', () => {
    it('accepts every allowed type, checks the copies and opens a review', async () => {
      const user = await newAccount();
      const files = await upload(user, [
        { name: 'de.pdf', body: testFiles.pdf() },
        { name: 'trang1.JPG', body: testFiles.jpeg() },
        { name: 'trang2.png', body: testFiles.png() },
        { name: 'lab.zip', body: testFiles.zip() },
        { name: 'ghi-chu.docx', body: testFiles.docx() },
        { name: 'slide.pptx', body: testFiles.pptx() },
      ]);
      const readsBefore = storage.reads.length;

      const res = await submit(
        user,
        details(files, {
          description: 'Đề ca 1\nCó đáp án',
          semester: 1,
          examTerm: 'FINAL',
          lecturerId: lecturer.id,
        }),
      ).expect(201);

      const resource = dataOf<OwnResource>(res);
      expect(res.body).toMatchObject({
        data: {
          status: 'PENDING',
          rejectionReason: null,
          description: 'Đề ca 1\nCó đáp án',
          examTerm: 'FINAL',
          subject: { id: subject.id },
          lecturer: { id: lecturer.id, name: 'GV A' },
        },
      });
      expect(resource.files.map((f) => [f.originalName, f.fileKind])).toEqual([
        ['de.pdf', 'PDF'],
        ['trang1.JPG', 'IMAGE'],
        ['trang2.png', 'IMAGE'],
        ['lab.zip', 'ZIP'],
        ['ghi-chu.docx', 'DOCX'],
        ['slide.pptx', 'PPTX'],
      ]);
      const json = JSON.stringify(res.body);
      for (const secret of ['r2Key', 'sha256', 'dedupeKey', 'staging']) {
        expect(json).not.toContain(secret);
      }

      const reviews = await prisma.moderationReview.findMany({
        where: { resourceId: resource.id },
      });
      expect(reviews).toEqual([
        expect.objectContaining({ decision: null, reviewerId: null }),
      ]);
      const stored = await prisma.resourceFile.findMany({
        where: { resourceId: resource.id },
      });
      for (const file of stored) {
        expect(file.r2Key).toMatch(
          new RegExp(`^resources/${resource.id}/[0-9a-f-]{36}\\.[a-z]+$`),
        );
        expect(file.dedupeKey).toBe(file.sha256);
        expect(storage.objects.has(file.r2Key)).toBe(true);
      }
      expect(storage.keysUnder(`staging/${user.id}/`)).toEqual([]);
      // Only the copies were read, never the staging objects.
      const reads = storage.reads.slice(readsBefore);
      expect(reads.length).toBeGreaterThan(0);
      expect(
        reads.every((k) => k.startsWith(`resources/${resource.id}/`)),
      ).toBe(true);
    });

    it('accepts Office files with a large picture first, and ZIPs of Java and Android projects', async () => {
      const user = await newAccount();
      const files = await upload(user, [
        { name: 'ghi-chu.docx', body: testFiles.docxPictureFirst() },
        { name: 'slide.pptx', body: testFiles.pptxPictureFirst() },
        { name: 'android.zip', body: testFiles.androidLab() },
        { name: 'java.zip', body: testFiles.javaLab() },
      ]);
      const res = await submit(user, details(files)).expect(201);
      const stored = await prisma.resourceFile.findMany({
        where: { resourceId: dataOf<OwnResource>(res).id },
        orderBy: { id: 'asc' },
      });
      expect(stored.map((f) => [f.fileKind, f.mimeType])).toEqual([
        ['DOCX', MIME.docx],
        ['PPTX', MIME.pptx],
        ['ZIP', MIME.zip],
        ['ZIP', MIME.zip],
      ]);
    });

    it('keeps the checked copy when the staging object changes afterwards', async () => {
      const user = await newAccount();
      const pdf = testFiles.pdf();
      const files = await upload(user, [{ name: 'de.pdf', body: pdf }]);
      // The link still works, so the student could overwrite staging right after the copy.
      storage.afterCopy = (fromKey) =>
        storage.objects.set(fromKey, testFiles.exe());
      try {
        const res = await submit(user, details(files)).expect(201);
        const [stored] = await prisma.resourceFile.findMany({
          where: { resourceId: dataOf<OwnResource>(res).id },
        });
        expect(stored.sha256).toBe(
          createHash('sha256').update(pdf).digest('hex'),
        );
        expect(storage.objects.get(stored.r2Key)).toEqual(pdf);
      } finally {
        storage.afterCopy = undefined;
      }
    });

    it('accepts a shared subject with a lecturer of the shared faculty', async () => {
      const user = await newAccount();
      const generalLecturer = await prisma.lecturer.create({
        data: { facultyId: general.id, name: 'GV chung' },
      });
      const files = await upload(user, [
        { name: 'a.pdf', body: testFiles.pdf() },
      ]);
      await submit(
        user,
        details(files, {
          subjectId: sharedSubject.id,
          lecturerId: generalLecturer.id,
          type: 'DOCUMENT',
        }),
      ).expect(201);
    });

    it.each([
      ['a renamed program', 'de.pdf', testFiles.exe],
      ['a PDF named as a picture', 'anh.png', testFiles.pdf],
    ])('refuses %s and leaves nothing behind', async (_, name, make) => {
      const user = await newAccount();
      const copiesBefore = storage.keysUnder('resources/').length;
      const files = await upload(user, [
        { name: 'ok.pdf', body: testFiles.pdf() },
        { name, body: make() },
      ]);

      const res = await submit(user, details(files)).expect(400);

      expect(res.body).toMatchObject(errorOf('INVALID_FILE_TYPE'));
      expect(storage.keysUnder('resources/')).toHaveLength(copiesBefore);
      expect(
        await prisma.resource.count({ where: { uploaderId: user.id } }),
      ).toBe(0);
      // Staging stays, so the student can fix the form and submit again.
      expect(storage.keysUnder(`staging/${user.id}/`)).toHaveLength(2);
    });

    it('refuses an upload that was never sent, or that belongs to someone else', async () => {
      const user = await newAccount();
      const res = await askLinks(user, [
        { name: 'a.pdf', mimeType: MIME.pdf, sizeBytes: 10 },
      ]).expect(201);
      const [{ uploadId }] = dataOf<{ uploadId: string }[]>(res);
      const notSent = await submit(
        user,
        details([{ uploadId, originalName: 'a.pdf' }]),
      ).expect(400);
      expect(notSent.body).toMatchObject(errorOf('UPLOAD_NOT_FOUND'));

      const theirs = await upload(await newAccount(), [
        { name: 'b.pdf', body: testFiles.pdf() },
      ]);
      const stolen = await submit(user, details(theirs)).expect(400);
      expect(stolen.body).toMatchObject(errorOf('UPLOAD_NOT_FOUND'));
    });

    it('answers UPLOAD_NOT_FOUND when the upload disappears before the copy', async () => {
      const user = await newAccount();
      const copiesBefore = storage.keysUnder('resources/').length;
      const [file] = await upload(user, [
        { name: 'a.pdf', body: testFiles.pdf() },
      ]);
      // A double submit: HEAD still sees the object, then the first request clears staging.
      const staging = `staging/${user.id}/${file.uploadId}`;
      storage.fakeSizes.set(staging, 100);
      storage.objects.delete(staging);

      const res = await submit(user, details([file])).expect(400);
      expect(res.body).toMatchObject(errorOf('UPLOAD_NOT_FOUND'));
      expect(storage.keysUnder('resources/')).toHaveLength(copiesBefore);
    });

    it('measures the real size, not the declared one', async () => {
      const user = await newAccount();
      const [file] = await upload(user, [
        { name: 'a.pdf', body: testFiles.pdf() },
      ]);
      storage.fakeSizes.set(`staging/${user.id}/${file.uploadId}`, 50 * MB + 1);
      const res = await submit(user, details([file])).expect(400);
      expect(res.body).toMatchObject({
        error: { code: 'FILE_TOO_LARGE', details: { maxBytes: 50 * MB } },
      });
    });

    it('stops reading a copy that turns out larger than 50 MB', async () => {
      const user = await newAccount();
      const copiesBefore = storage.keysUnder('resources/').length;
      const [file] = await upload(user, [
        { name: 'a.pdf', body: testFiles.pdf() },
      ]);
      const staging = `staging/${user.id}/${file.uploadId}`;
      // HEAD says small, but the bytes are larger: only the streamed count can catch it.
      storage.objects.set(
        staging,
        Buffer.concat([testFiles.pdf(), Buffer.alloc(50 * MB)]),
      );
      storage.fakeSizes.set(staging, 100);
      try {
        const res = await submit(user, details([file])).expect(400);
        expect(res.body).toMatchObject({
          error: { code: 'FILE_TOO_LARGE', details: { maxBytes: 50 * MB } },
        });
        expect(storage.keysUnder('resources/')).toHaveLength(copiesBefore);
        expect(
          await prisma.resource.count({ where: { uploaderId: user.id } }),
        ).toBe(0);
      } finally {
        storage.objects.delete(staging);
      }
    });

    it('reports a failed R2 read as STORAGE_ERROR and leaves nothing behind', async () => {
      const user = await newAccount();
      const copiesBefore = storage.keysUnder('resources/').length;
      const files = await upload(user, [
        { name: 'a.pdf', body: testFiles.pdf() },
      ]);
      storage.failReads = true;
      try {
        const res = await submit(user, details(files)).expect(502);
        expect(res.body).toMatchObject(errorOf('STORAGE_ERROR'));
      } finally {
        storage.failReads = false;
      }
      expect(storage.keysUnder('resources/')).toHaveLength(copiesBefore);
    });

    it('refuses invisible format characters in file names', async () => {
      const user = await newAccount();
      // U+202E flips the text direction: "bai\u202Efdp.exe" would show as "baiexe.pdf".
      const links = await askLinks(user, [
        { name: 'bai\u202Efdp.pdf', mimeType: MIME.pdf, sizeBytes: 10 },
      ]).expect(400);
      expect(links.body).toMatchObject(errorOf('VALIDATION_FAILED'));

      const [file] = await upload(user, [
        { name: 'de.pdf', body: testFiles.pdf() },
      ]);
      const res = await submit(
        user,
        details([{ ...file, originalName: 'de\u200Bthi.pdf' }]),
      ).expect(400);
      expect(res.body).toMatchObject(errorOf('VALIDATION_FAILED'));
    });

    it('checks the subject, the lecturer and the exam term', async () => {
      const user = await newAccount();
      const files = await upload(user, [
        { name: 'a.pdf', body: testFiles.pdf() },
      ]);
      const cases: [object, string, string][] = [
        [{ subjectId: randomUUID() }, 'subjectId', 'not_found'],
        [{ lecturerId: randomUUID() }, 'lecturerId', 'not_found'],
        [{ lecturerId: foreignLecturer.id }, 'lecturerId', 'wrong_faculty'],
        [{ type: 'LAB', examTerm: 'MIDTERM' }, 'examTerm', 'not_allowed'],
        [{ academicYear: 1999 }, 'academicYear', 'too_small'],
        [
          { academicYear: new Date().getFullYear() + 2 },
          'academicYear',
          'custom',
        ],
        [{ semester: 4 }, 'semester', 'too_big'],
        [{ title: ' ' }, 'title', 'too_small'],
        [{ files: [] }, 'files', 'too_small'],
        [{ status: 'APPROVED' }, 'status', 'unrecognized_keys'],
      ];
      for (const [change, field, issue] of cases) {
        const res = await submit(user, details(files, change)).expect(400);
        expect(res.body).toMatchObject({
          error: { code: 'VALIDATION_FAILED', details: [{ field, issue }] },
        });
      }
      const many = Array.from({ length: 11 }, () => ({
        uploadId: randomUUID(),
        originalName: 'a.pdf',
      }));
      // A fresh account: the 10 requests above used up this one's hourly limit.
      const tooMany = await submit(await newAccount(), details(many)).expect(
        400,
      );
      expect(tooMany.body).toMatchObject(errorOf('TOO_MANY_FILES'));
    });

    it('allows 10 submissions an hour per user', async () => {
      const user = await newAccount();
      for (let i = 0; i < 10; i++) await submit(user, {}).expect(400);
      await submit(user, {}).expect(429);
    });
  });

  describe('duplicate files', () => {
    it('refuses the same file twice in one submission', async () => {
      const user = await newAccount();
      const body = testFiles.pdf();
      const files = await upload(user, [
        { name: 'a.pdf', body },
        { name: 'b.pdf', body },
      ]);
      const res = await submit(user, details(files)).expect(409);
      expect(res.body).toMatchObject(errorOf('DUPLICATE_FILE'));
    });

    it('names the existing resource only once it is approved', async () => {
      const body = testFiles.pdf();
      const first = await submitPdf(await newAccount(), body);
      const user = await newAccount();

      const files = await upload(user, [{ name: 'a.pdf', body }]);
      const pending = await submit(user, details(files)).expect(409);
      expect(pending.body).toEqual({
        success: false,
        error: {
          code: 'DUPLICATE_FILE',
          message: expect.any(String) as string,
        },
      });

      await prisma.resource.update({
        where: { id: first.id },
        data: { status: 'APPROVED' },
      });
      const approved = await submit(user, details(files)).expect(409);
      expect(approved.body).toMatchObject({
        error: { code: 'DUPLICATE_FILE', details: { resourceId: first.id } },
      });
    });

    it('accepts a file again once its resource was rejected', async () => {
      const body = testFiles.pdf();
      const first = await submitPdf(await newAccount(), body);
      // What a rejection does (phase 4C): frees the hash of clean files.
      await prisma.resource.update({
        where: { id: first.id },
        data: {
          status: 'REJECTED',
          files: { updateMany: { where: {}, data: { dedupeKey: null } } },
        },
      });
      await submitPdf(await newAccount(), body);
    });

    it.each([
      ['removed by a moderator', { status: 'REMOVED' }, 'CLEAN'],
      ['infected', { status: 'REJECTED' }, 'INFECTED'],
    ] as const)('blocks a file that was %s', async (_, change, scanStatus) => {
      const body = testFiles.pdf();
      const first = await submitPdf(await newAccount(), body);
      await prisma.resource.update({ where: { id: first.id }, data: change });
      await prisma.resourceFile.updateMany({
        where: { resourceId: first.id },
        data: { scanStatus },
      });
      const user = await newAccount();
      const files = await upload(user, [{ name: 'a.pdf', body }]);
      const res = await submit(user, details(files)).expect(409);
      expect(res.body).toMatchObject(errorOf('FILE_BLOCKED'));
    });

    it('lets only one of two simultaneous submissions of a file through', async () => {
      const body = testFiles.pdf();
      const users = [await newAccount(), await newAccount()];
      const uploads = await Promise.all(
        users.map((u) => upload(u, [{ name: 'a.pdf', body }])),
      );
      const results = await Promise.all(
        users.map((u, i) => submit(u, details(uploads[i]))),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409);
      expect(loser?.body).toMatchObject(errorOf('DUPLICATE_FILE'));
      expect(
        await prisma.resourceFile.count({
          where: { resource: { uploaderId: { in: users.map((u) => u.id) } } },
        }),
      ).toBe(1);
    });
  });

  describe('GET /me/uploads', () => {
    it('lists only the caller’s resources, newest first, with the rejection reason', async () => {
      const user = await newAccount();
      const older = await submitPdf(user);
      const newer = await submitPdf(user);
      await submitPdf(await newAccount());
      await prisma.resource.update({
        where: { id: older.id },
        data: { status: 'REJECTED' },
      });
      await prisma.moderationReview.updateMany({
        where: { resourceId: older.id },
        data: {
          decision: 'REJECTED',
          reason: 'Ảnh bị mờ',
          decidedAt: new Date(),
        },
      });

      const all = await send('get', '/me/uploads', user).expect(200);
      expect(dataOf<OwnResource[]>(all).map((r) => r.id)).toEqual([
        newer.id,
        older.id,
      ]);
      expect(all.body).toMatchObject({
        meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
      });
      expect(JSON.stringify(all.body)).not.toMatch(/r2Key|sha256|dedupeKey/);

      const rejected = await send(
        'get',
        '/me/uploads?status=REJECTED',
        user,
      ).expect(200);
      expect(dataOf<OwnResource[]>(rejected)).toEqual([
        expect.objectContaining({ id: older.id, rejectionReason: 'Ảnh bị mờ' }),
      ]);

      const page2 = await send(
        'get',
        '/me/uploads?pageSize=1&page=2',
        user,
      ).expect(200);
      expect(dataOf<OwnResource[]>(page2).map((r) => r.id)).toEqual([older.id]);

      await send('get', '/me/uploads?status=LOST', user).expect(400);
      await http().get('/api/v1/me/uploads').expect(401);
    });
  });

  describe('PATCH /resources/:id', () => {
    it('edits details while pending, and null clears an optional field', async () => {
      const user = await newAccount();
      const resource = await submitPdf(user);
      const path = `/resources/${resource.id}`;

      const res = await send('patch', path, user)
        .send({ title: 'Đề HK1', lecturerId: lecturer.id, semester: 2 })
        .expect(200);
      expect(res.body).toMatchObject({
        data: { title: 'Đề HK1', semester: 2, lecturer: { id: lecturer.id } },
      });
      const cleared = await send('patch', path, user)
        .send({ lecturerId: null, semester: null, description: '' })
        .expect(200);
      expect(cleared.body).toMatchObject({
        data: { lecturer: null, semester: null, description: null },
      });
    });

    it('checks the kept lecturer against a new subject', async () => {
      const user = await newAccount();
      const resource = await submitPdf(user);
      const path = `/resources/${resource.id}`;
      await send('patch', path, user)
        .send({ lecturerId: lecturer.id })
        .expect(200);

      const res = await send('patch', path, user)
        .send({ subjectId: sharedSubject.id })
        .expect(400);
      expect(res.body).toMatchObject({
        error: { details: [{ field: 'lecturerId', issue: 'wrong_faculty' }] },
      });
      await send('patch', path, user)
        .send({ subjectId: sharedSubject.id, lecturerId: null })
        .expect(200);
    });

    it('refuses an empty body, files and the type', async () => {
      const user = await newAccount();
      const { id } = await submitPdf(user);
      for (const body of [{}, { type: 'LAB' }, { files: [] }]) {
        await send('patch', `/resources/${id}`, user).send(body).expect(400);
      }
      await send('patch', '/resources/abc', user)
        .send({ title: 'X' })
        .expect(400);
    });

    it('hides other people’s pending resources and locks decided ones', async () => {
      const owner = await newAccount();
      const stranger = await newAccount();
      const resource = await submitPdf(owner);
      const path = `/resources/${resource.id}`;
      const edit = (account: Account) =>
        send('patch', path, account).send({ title: 'X' });

      expect((await edit(stranger).expect(404)).body).toMatchObject(
        errorOf('NOT_FOUND'),
      );
      await prisma.resource.update({
        where: { id: resource.id },
        data: { status: 'APPROVED' },
      });
      expect((await edit(stranger).expect(403)).body).toMatchObject(
        errorOf('FORBIDDEN'),
      );
      expect((await edit(owner).expect(409)).body).toMatchObject(
        errorOf('INVALID_STATE'),
      );
      await send('patch', `/resources/${randomUUID()}`, owner)
        .send({ title: 'X' })
        .expect(404);
    });
  });

  describe('DELETE /resources/:id', () => {
    it('withdraws a pending resource with its files and review, and the file can come back', async () => {
      const user = await newAccount();
      const body = testFiles.pdf();
      const resource = await submitPdf(user, body);
      const keys = (
        await prisma.resourceFile.findMany({
          where: { resourceId: resource.id },
        })
      ).map((f) => f.r2Key);

      const res = await send(
        'delete',
        `/resources/${resource.id}`,
        user,
      ).expect(200);
      expect(res.body).toEqual({ success: true, data: null });
      expect(await prisma.resource.count({ where: { id: resource.id } })).toBe(
        0,
      );
      expect(
        await prisma.moderationReview.count({
          where: { resourceId: resource.id },
        }),
      ).toBe(0);
      expect(keys.some((k) => storage.objects.has(k))).toBe(false);

      await submitPdf(user, body);
    });

    it('withdraws a rejected resource, but not an approved or infected one', async () => {
      const user = await newAccount();
      const [rejected, approved, infected] = [
        await submitPdf(user),
        await submitPdf(user),
        await submitPdf(user),
      ];
      await prisma.resource.updateMany({
        where: { id: { in: [rejected.id, infected.id] } },
        data: { status: 'REJECTED' },
      });
      await prisma.resource.update({
        where: { id: approved.id },
        data: { status: 'APPROVED' },
      });
      await prisma.resourceFile.updateMany({
        where: { resourceId: infected.id },
        data: { scanStatus: 'INFECTED' },
      });

      await send('delete', `/resources/${rejected.id}`, user).expect(200);
      for (const { id } of [approved, infected]) {
        const res = await send('delete', `/resources/${id}`, user).expect(409);
        expect(res.body).toMatchObject(errorOf('INVALID_STATE'));
      }
    });

    it('refuses other people’s resources', async () => {
      const resource = await submitPdf(await newAccount());
      const stranger = await newAccount();
      await send('delete', `/resources/${resource.id}`, stranger).expect(404);
      await prisma.resource.update({
        where: { id: resource.id },
        data: { status: 'APPROVED' },
      });
      await send('delete', `/resources/${resource.id}`, stranger).expect(403);
      await http().delete(`/api/v1/resources/${resource.id}`).expect(401);
    });
  });

  describe('lecturers', () => {
    const create = (body: object, account: Account = admin) =>
      http()
        .post('/api/v1/admin/lecturers')
        .auth(account.token, { type: 'bearer' })
        .send(body);
    const rename = (id: string, body: object, account: Account = admin) =>
      http()
        .patch(`/api/v1/admin/lecturers/${id}`)
        .auth(account.token, { type: 'bearer' })
        .send(body);

    it('lets only admins manage lecturers', async () => {
      const body = { facultyId: faculty.id, name: 'Không được' };
      await http().post('/api/v1/admin/lecturers').send(body).expect(401);
      const user = await newAccount();
      expect((await create(body, user).expect(403)).body).toMatchObject(
        errorOf('FORBIDDEN'),
      );
      await rename(lecturer.id, { name: 'X' }, user).expect(403);
    });

    it('refuses a name the faculty already has, ignoring accents, case and spaces', async () => {
      const res = await create({
        facultyId: faculty.id,
        name: ' Nguyễn   Văn A ',
      }).expect(201);
      expect(dataOf<Lecturer>(res)).toEqual({
        id: expect.any(String) as string,
        facultyId: faculty.id,
        name: 'Nguyễn Văn A',
      });

      for (const name of ['Nguyễn Văn A', 'nguyen van a', 'NGUYỄN  VĂN A']) {
        const dup = await create({ facultyId: faculty.id, name }).expect(409);
        expect(dup.body).toMatchObject(errorOf('CONFLICT'));
      }
      await create({ facultyId: otherFaculty.id, name: 'Nguyễn Văn A' }).expect(
        201,
      );
      await create({ facultyId: faculty.id, name: 'Nguyễn Văn An' }).expect(
        201,
      );
    });

    it('checks the faculty and the name', async () => {
      const unknown = await create({
        facultyId: randomUUID(),
        name: 'Ai đó',
      }).expect(400);
      expect(unknown.body).toMatchObject({
        error: { details: [{ field: 'facultyId', issue: 'not_found' }] },
      });
      for (const name of ['', '???', 'A\u0000B', 'x'.repeat(101)]) {
        await create({ facultyId: faculty.id, name }).expect(400);
      }
    });

    it('renames, but never moves a lecturer to another faculty', async () => {
      const { id } = dataOf<Lecturer>(
        await create({ facultyId: faculty.id, name: 'Tên sai' }).expect(201),
      );
      await create({ facultyId: faculty.id, name: 'Đã có' }).expect(201);

      const res = await rename(id, { name: 'Tên đúng' }).expect(200);
      expect(res.body).toMatchObject({ data: { id, name: 'Tên đúng' } });
      await rename(id, { name: 'Tên đúng' }).expect(200);
      await rename(id, { name: 'da co' }).expect(409);
      await rename(id, { name: 'X', facultyId: otherFaculty.id }).expect(400);
      await rename(randomUUID(), { name: 'X' }).expect(404);
    });

    it('lists a faculty’s lecturers by name, for everyone', async () => {
      const res = await http()
        .get(`/api/v1/faculties/${otherFaculty.slug}/lecturers`)
        .expect(200);
      const names = dataOf<Lecturer[]>(res).map((l) => l.name);
      expect(names).toEqual(
        [...names].sort((a, b) => a.localeCompare(b, 'vi')),
      );
      expect(names).toContain('GV B');
      expect(names).not.toContain('GV A');

      await http()
        .get(`/api/v1/faculties/khong-co-${key}/lecturers`)
        .expect(404);
    });
  });
});
