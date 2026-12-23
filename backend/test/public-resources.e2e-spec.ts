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
import { type Prisma, PrismaClient } from '../src/generated/prisma/client';
import { FakeJobs } from './fake-jobs';
import { FakeStorage } from './fake-storage';

const PASSWORD = 'matkhau1!';
const HIDDEN = ['PENDING', 'REJECTED', 'REMOVED'] as const;

interface Card {
  id: string;
  title: string;
}
interface ListBody {
  data: Card[];
  meta: { total: number; totalPages: number };
}
type Seed = Partial<Prisma.ResourceUncheckedCreateInput>;

/** Every row hangs on the faculties and the user made here; afterAll deletes exactly those. */
describe('Public resources (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID().slice(0, 8);
  const email = `e2e-${randomUUID()}@example.com`;
  let userId: string;
  let token: string;
  let facultyIds: string[];
  /** Hyphenated code; the other subject belongs to a shared faculty. */
  let web: string;
  let philosophy: string;
  let lecturerId: string;

  const get = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`);
  async function list(query: Record<string, string | number>) {
    const res = await get('/resources').query(query);
    expect(res.status).toBe(200);
    return res.body as ListBody;
  }
  /** Ids in order; `subjectId` keeps rows of other test files out. */
  const idsOf = async (query: Record<string, string | number>) =>
    (await list({ pageSize: 50, ...query })).data.map((card) => card.id);
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;

  async function seed(options: Seed = {}, files = 1) {
    const row = await prisma.resource.create({
      data: {
        type: 'EXAM',
        subjectId: web,
        uploaderId: userId,
        title: 'Đề kiểm tra',
        academicYear: 2024,
        status: 'APPROVED',
        approvedAt: new Date(),
        ...(options.status === 'REMOVED' && {
          removalReason: 'x',
          removedAt: new Date(),
        }),
        ...options,
        files: {
          create: Array.from({ length: files }, (_, i) => ({
            r2Key: `resources/${randomUUID()}/${i}.bin`,
            originalName: `đề ${i}.pdf`,
            mimeType: 'application/pdf',
            fileKind: i === 0 ? ('PDF' as const) : ('IMAGE' as const),
            sizeBytes: 100n,
            sha256: randomUUID(),
            scanStatus: 'CLEAN' as const,
          })),
        },
      },
    });
    return row.id;
  }

  async function newSubject(facultyId: string, name: string, code: string) {
    const slug = `${name.length}-${randomUUID().slice(0, 8)}`;
    const row = await prisma.subject.create({
      data: { facultyId, code, name, slug, kind: 'BOTH' },
    });
    return row.id;
  }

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

    const [own, shared] = await Promise.all(
      [false, true].map((isGeneral) =>
        prisma.faculty.create({
          data: {
            code: `P${Number(isGeneral)}-${key}`,
            name: 'Khoa thử',
            slug: `p${Number(isGeneral)}-${key}`,
            isGeneral,
          },
        }),
      ),
    );
    facultyIds = [own.id, shared.id];
    web = await newSubject(own.id, 'Lập trình Web', `INT-${key}`);
    philosophy = await newSubject(
      shared.id,
      'Triết học Mác - Lênin',
      `TRIET_${key}`,
    );
    const lecturer = await prisma.lecturer.create({
      data: { facultyId: own.id, name: 'Nguyễn Văn A' },
    });
    lecturerId = lecturer.id;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: `Người gửi ${key}`,
        emailVerifiedAt: new Date(),
      },
    });
    userId = user.id;
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD });
    token = dataOf<{ accessToken: string }>(login).accessToken;
  });

  afterEach(async () => {
    await prisma.resource.deleteMany({
      where: { subject: { facultyId: { in: facultyIds } } },
    });
  });

  afterAll(async () => {
    await app.close();
    const mine = { facultyId: { in: facultyIds } };
    await prisma.lecturer.deleteMany({ where: mine });
    await prisma.subject.deleteMany({ where: mine });
    await prisma.faculty.deleteMany({ where: { id: { in: facultyIds } } });
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
  });

  it('never shows a resource that is not approved, not even to its uploader', async () => {
    const shown = await seed({ lecturerId });
    for (const status of HIDDEN) {
      const id = await seed({ status, lecturerId, academicYear: 2001 });
      for (const path of [`/resources/${id}`, `/resources/${id}/related`]) {
        const res = await get(path).auth(token, { type: 'bearer' }).expect(404);
        expect(res.body).toMatchObject({ error: { code: 'NOT_FOUND' } });
      }
    }
    expect(await idsOf({ subjectId: web })).toEqual([shown]);
    expect(await idsOf({ subjectId: web, q: 'kiem tra' })).toEqual([shown]);
    const related = await get(`/resources/${shown}/related`).expect(200);
    expect(dataOf<Card[]>(related)).toEqual([]);
    const years = await get(`/subjects/${web}/years`).expect(200);
    expect(dataOf(years)).toEqual([{ year: 2024, count: 1 }]);
    const lecturers = await get(`/subjects/${web}/lecturers`).expect(200);
    expect(dataOf(lecturers)).toEqual([
      { id: lecturerId, name: 'Nguyễn Văn A', count: 1 },
    ]);
    // `status` is not a filter.
    await get('/resources?status=PENDING').expect(400);
  });

  describe('GET /resources', () => {
    it('filters by each field, and by several together', async () => {
      const exam = await seed({
        lecturerId,
        semester: 1,
        examTerm: 'FINAL',
        academicYear: 2023,
      });
      const lab = await seed({ type: 'LAB', semester: 2 });
      const shared = await seed({ subjectId: philosophy });

      const only: Record<string, string | number>[] = [
        { lecturerId },
        { type: 'EXAM' },
        { semester: 1 },
        { examTerm: 'FINAL' },
        { year: 2023 },
        { type: 'EXAM', year: 2023, semester: 1, q: 'kiem tra' },
      ];
      for (const query of only) {
        expect(await idsOf({ subjectId: web, ...query })).toEqual([exam]);
      }
      expect(await idsOf({ subjectId: web, type: 'EXAM', year: 2024 })).toEqual(
        [],
      );
      // A faculty's list leaves the shared subjects out.
      expect(await idsOf({ faculty: `p0-${key}` })).toEqual([lab, exam]);
      expect(await idsOf({ faculty: `p1-${key}` })).toEqual([shared]);
      expect(await idsOf({ faculty: 'khong-co' })).toEqual([]);
      expect(await idsOf({ subjectId: randomUUID() })).toEqual([]);
    });

    it.each([
      'type=QUIZ',
      'subjectId=abc',
      'semester=4',
      'year=abc',
      'sort=title',
      'faculty=A%20B',
      'pageSize=51',
      'q=a%00b',
      `q=${'a'.repeat(101)}`,
      'extra=1',
    ])('refuses ?%s', async (query) => {
      const res = await get(`/resources?${query}`).expect(400);
      expect(res.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    });

    it('searches without accents, across title, description, subject and year', async () => {
      const id = await seed({
        subjectId: philosophy,
        title: 'Đề cuối kỳ',
        description: 'Ca sáng',
        academicYear: 2022,
      });
      const other = await seed({ title: 'Đề giữa kỳ' });
      const search = async (q: string) =>
        (await idsOf({ q })).filter((found) => [id, other].includes(found));

      for (const q of [
        'Đề cuối kỳ',
        'de cuoi ky',
        'CUỐI KỲ',
        'Đề cuối kỳ'.normalize('NFD'),
        'triet hoc cuoi ky',
        'ca sang triết 2022',
        `triet ${key}`,
        `TRIET_${key}`,
      ]) {
        expect([q, await search(q)]).toEqual([q, [id]]);
      }
      for (const q of [`INT-${key}`, `int ${key}`, `web ${key} giua`]) {
        expect([q, await search(q)]).toEqual([q, [other]]);
      }
      for (const q of [
        'cuoi web',
        'tri cuoi ky',
        '???',
        "'; DROP TABLE x; --",
        'a & | ! (',
        '\\',
      ]) {
        expect([q, await search(q)]).toEqual([q, []]);
      }
      // An empty box is no filter.
      expect(await idsOf({ subjectId: web, q: '  ' })).toEqual([other]);
    });

    it('splits words at hyphens, slashes, dots and underscores', async () => {
      const range = await seed({ title: 'Giải tích 2023-2024' });
      const term = await seed({ title: 'Đề HK1/2023 ca_2 – v1.5' });
      const code = await seed({ title: 'Ôn INT-101' });
      const mac = await seed({ subjectId: philosophy, title: 'Tóm tắt' });
      const mine = [range, term, code, mac];
      const cases: [string, string[]][] = [
        ['giải tích 2024', [range]],
        ['2023-2024 giai tich', [range]],
        ['2023/2024 giai tich', [range]],
        ['hk1', [term]],
        ['HK1/2023', [term]],
        ['hk1-2023 ca 2 v1', [term]],
        ['INT-101', [code]],
        ['int 101', [code]],
        ['int101', []],
        ['mác-lênin tom tat', [mac]],
        ['Mác – Lênin tóm tắt', [mac]],
      ];
      for (const [q, expected] of cases) {
        const found = (await idsOf({ q })).filter((id) => mine.includes(id));
        expect([q, found]).toEqual([q, expected]);
      }
    });

    it('sorts, and no page repeats or skips a row with the same time', async () => {
      const createdAt = new Date('2024-01-01T00:00:00Z');
      const same = [];
      for (let i = 0; i < 5; i++) same.push(await seed({ createdAt }));
      const newest = await seed({ title: 'Mới' });
      const pages = [1, 2, 3].map((page) =>
        list({ subjectId: web, pageSize: 2, page }),
      );
      const seen = (await Promise.all(pages)).flatMap((page) => page.data);
      expect(seen[0].id).toBe(newest);
      expect(seen.map((card) => card.id).sort()).toEqual(
        [...same, newest].sort(),
      );
      const { meta } = await list({
        subjectId: web,
        q: 'kiem tra',
        year: 2024,
        pageSize: 2,
      });
      expect(meta).toMatchObject({ total: 5, totalPages: 3 });
      const beyond = await list({ subjectId: web, page: 9 });
      expect(beyond).toMatchObject({ data: [], meta: { total: 6 } });
    });

    it('sorts by rating, then by the number of ratings', async () => {
      const few = await seed({ ratingAvg: 5, ratingCount: 1 });
      const many = await seed({ ratingAvg: 5, ratingCount: 50 });
      const low = await seed({ ratingAvg: 3.5, ratingCount: 90 });
      expect(await idsOf({ subjectId: web, sort: '-ratingAvg' })).toEqual([
        many,
        few,
        low,
      ]);
    });
  });

  it('shows a card and a detail without any internal field', async () => {
    const id = await seed(
      { lecturerId, description: 'Ca 1', ratingAvg: 4.25, ratingCount: 4 },
      2,
    );
    const shared = {
      id,
      type: 'EXAM',
      title: 'Đề kiểm tra',
      academicYear: 2024,
      semester: null,
      examTerm: null,
      subject: { id: web, code: `INT-${key}`, name: 'Lập trình Web' },
      faculty: { code: `P0-${key}`, name: 'Khoa thử', slug: `p0-${key}` },
      lecturer: { id: lecturerId, name: 'Nguyễn Văn A' },
      uploader: { displayName: `Người gửi ${key}` },
      ratingAvg: 4.25,
      ratingCount: 4,
      viewCount: 0,
      downloadCount: 0,
      hasSolution: false,
      createdAt: expect.any(String) as unknown,
    };
    const { data } = await list({ subjectId: web });
    expect(data).toStrictEqual([
      { ...shared, fileKind: 'PDF', pageCount: null, fileCount: 2 },
    ]);
    const file = {
      id: expect.any(String) as unknown,
      sizeBytes: 100,
      pageCount: null,
    };
    const detail = await get(`/resources/${id}`).expect(200);
    expect(dataOf(detail)).toStrictEqual({
      ...shared,
      description: 'Ca 1',
      approvedAt: expect.any(String) as unknown,
      files: [
        { ...file, originalName: 'đề 0.pdf', fileKind: 'PDF' },
        { ...file, originalName: 'đề 1.pdf', fileKind: 'IMAGE' },
      ],
    });

    await prisma.resource.update({ where: { id }, data: { uploaderId: null } });
    const anonymous = await get(`/resources/${id}`).expect(200);
    expect(dataOf(anonymous)).toMatchObject({ uploader: null });
    await get('/resources/abc').expect(400);
    await get(`/resources/${randomUUID()}`).expect(404);
  });

  it('lists up to 6 related: same subject, same type first, then newest year', async () => {
    const id = await seed();
    await seed({ subjectId: philosophy });
    const document = await seed({ type: 'DOCUMENT', academicYear: 2026 });
    const old = await seed({ academicYear: 2020 });
    const recent = await seed({ academicYear: 2025 });
    const related = async () =>
      dataOf<Card[]>(await get(`/resources/${id}/related`).expect(200)).map(
        (card) => card.id,
      );
    expect(await related()).toEqual([recent, old, document]);
    for (let i = 0; i < 4; i++) await seed({ academicYear: 2021 });
    const six = await related();
    expect(six).toHaveLength(6);
    expect(six).not.toContain(document);
  });

  it('counts lecturers and years per type, and knows its subjects', async () => {
    await seed({ lecturerId, academicYear: 2023 });
    await seed({ lecturerId });
    await seed({ lecturerId, type: 'DOCUMENT' });
    const read = async (path: string) =>
      dataOf(await get(`/subjects/${path}`).expect(200));
    expect(await read(`${web}/years`)).toEqual([
      { year: 2024, count: 2 },
      { year: 2023, count: 1 },
    ]);
    expect(await read(`${web}/years?type=DOCUMENT`)).toEqual([
      { year: 2024, count: 1 },
    ]);
    expect(await read(`${web}/lecturers?type=EXAM`)).toMatchObject([
      { count: 2 },
    ]);
    expect(await read(`${web}/lecturers?type=LAB`)).toEqual([]);
    for (const list of ['years', 'lecturers']) {
      await get(`/subjects/${randomUUID()}/${list}`).expect(404);
      await get(`/subjects/${web}/${list}?type=X`).expect(400);
    }
  });
});
