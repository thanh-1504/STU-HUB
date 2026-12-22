import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { PrismaClient } from '../src/generated/prisma/client';
import type {
  ResourceStatus,
  ResourceType,
  UserRole,
} from '../src/generated/prisma/enums';

const PASSWORD = 'matkhau1!';

interface SubjectBody {
  id: string;
  facultyId: string;
  code: string;
  name: string;
  slug: string;
  examCount: number;
}

/** Every row hangs on faculties and emails made here; afterAll deletes exactly those. */
describe('Catalog (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID();
  const emails: string[] = [];
  const tokens = {} as Record<UserRole, string>;
  let faculty: { id: string; slug: string };
  let otherFaculty: { id: string; slug: string };
  let general: { id: string; slug: string };

  const http = () => request(app.getHttpServer());
  const get = (path: string) => http().get(`/api/v1${path}`);
  const newCode = () =>
    `T-${randomUUID().replaceAll('-', '').slice(0, 20)}`.toUpperCase();
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const errorOf = (code: string) => ({ success: false, error: { code } });

  function create(body: object, role: UserRole = 'ADMIN') {
    return http()
      .post('/api/v1/admin/subjects')
      .auth(tokens[role], { type: 'bearer' })
      .send(body);
  }
  function update(id: string, body: object, role: UserRole = 'ADMIN') {
    return http()
      .patch(`/api/v1/admin/subjects/${id}`)
      .auth(tokens[role], { type: 'bearer' })
      .send(body);
  }
  async function newSubject(name: string, extra: object = {}) {
    const res = await create({
      facultyId: faculty.id,
      code: newCode(),
      name,
      kind: 'THEORY',
      ...extra,
    }).expect(201);
    return dataOf<SubjectBody>(res);
  }
  function addResource(
    subjectId: string,
    type: ResourceType,
    status: ResourceStatus,
    lecturerId?: string,
  ) {
    return prisma.resource.create({
      data: {
        subjectId,
        type,
        status,
        lecturerId,
        title: 'Test',
        academicYear: 2024,
      },
      select: { id: true },
    });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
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
      newFaculty('CA'),
      newFaculty('CB'),
      newFaculty('CG', true),
    ]);

    const passwordHash = await hash(PASSWORD, 4);
    for (const role of ['USER', 'MODERATOR', 'ADMIN'] as const) {
      const email = `e2e-${randomUUID()}@example.com`;
      emails.push(email);
      await prisma.user.create({
        data: {
          email,
          passwordHash,
          displayName: role,
          role,
          emailVerifiedAt: new Date(),
        },
      });
      const res = await http()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      tokens[role] = dataOf<{ accessToken: string }>(res).accessToken;
    }
  });

  afterAll(async () => {
    await app.close();
    const facultyIds = [faculty, otherFaculty, general].map((f) => f.id);
    const ours = { facultyId: { in: facultyIds } };
    await prisma.resource.deleteMany({ where: { subject: ours } });
    await prisma.lecturer.deleteMany({ where: ours });
    await prisma.subject.deleteMany({ where: ours });
    await prisma.faculty.deleteMany({ where: { id: { in: facultyIds } } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('who may manage subjects', () => {
    const body = () => ({
      facultyId: faculty.id,
      code: newCode(),
      name: 'Không được tạo',
      kind: 'THEORY',
    });

    it('refuses guests', async () => {
      const post = await http()
        .post('/api/v1/admin/subjects')
        .send(body())
        .expect(401);
      expect(post.body).toMatchObject(errorOf('UNAUTHENTICATED'));
      await http()
        .patch(`/api/v1/admin/subjects/${randomUUID()}`)
        .send({ name: 'X' })
        .expect(401);
    });

    it.each(['USER', 'MODERATOR'] as const)('refuses a %s', async (role) => {
      const res = await create(body(), role).expect(403);
      expect(res.body).toMatchObject(errorOf('FORBIDDEN'));
      await update(randomUUID(), { name: 'X' }, role).expect(403);
    });
  });

  describe('POST /admin/subjects', () => {
    it('creates a subject with an upper-case code and a slug', async () => {
      const code = newCode();
      const res = await create({
        facultyId: faculty.id,
        code: ` ${code.toLowerCase()} `,
        name: ' Điện tử số ',
        kind: 'BOTH',
      }).expect(201);
      expect(res.body).toEqual({
        success: true,
        data: {
          id: expect.any(String) as string,
          facultyId: faculty.id,
          code,
          name: 'Điện tử số',
          slug: 'dien-tu-so',
          kind: 'BOTH',
          examCount: 0,
        },
      });
    });

    it('refuses a code that is taken, in any faculty', async () => {
      const { code } = await newSubject('Mã trùng');
      const res = await create({
        facultyId: otherFaculty.id,
        code,
        name: 'Tên khác',
        kind: 'THEORY',
      }).expect(409);
      expect(res.body).toMatchObject(errorOf('CONFLICT'));
    });

    it('refuses the same name in one faculty but not in another', async () => {
      await newSubject('Tên trùng');
      const body = { code: newCode(), name: 'ten TRUNG', kind: 'THEORY' };
      await create({ ...body, facultyId: faculty.id }).expect(409);
      await create({ ...body, facultyId: otherFaculty.id }).expect(201);
    });

    it('lets only one of two identical requests through', async () => {
      const body = {
        facultyId: faculty.id,
        code: newCode(),
        name: 'Tạo cùng lúc',
        kind: 'THEORY',
      };
      const results = await Promise.all([create(body), create(body)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('names an unknown faculty in the error', async () => {
      const res = await create({
        facultyId: randomUUID(),
        code: newCode(),
        name: 'Khoa lạ',
        kind: 'THEORY',
      }).expect(400);
      expect(res.body).toMatchObject({
        error: {
          code: 'VALIDATION_FAILED',
          details: [{ field: 'facultyId', issue: 'not_found' }],
        },
      });
    });

    it.each([
      ['a missing name', { name: undefined }, 'name'],
      ['a name without letters', { name: '???' }, 'name'],
      ['a control character', { name: 'A\u0000B' }, 'name'],
      ['a code with accents', { code: 'TOÁN' }, 'code'],
      ['an unknown kind', { kind: 'OTHER' }, 'kind'],
      ['an unknown field', { slug: 'x' }, 'slug'],
    ])('refuses %s', async (_, change, field) => {
      const res = await create({
        facultyId: faculty.id,
        code: newCode(),
        name: 'Sai dữ liệu',
        kind: 'THEORY',
        ...change,
      }).expect(400);
      expect(res.body).toMatchObject({
        error: { code: 'VALIDATION_FAILED', details: [{ field }] },
      });
    });
  });

  describe('PATCH /admin/subjects/:id', () => {
    it('changes each field and keeps the slug', async () => {
      const subject = await newSubject('Tên cũ');
      const code = newCode();
      for (const change of [
        { name: 'Tên mới' },
        { kind: 'PRACTICAL' },
        { code },
        { facultyId: otherFaculty.id },
      ]) {
        const res = await update(subject.id, change).expect(200);
        expect(res.body).toMatchObject({
          data: { id: subject.id, slug: 'ten-cu', ...change },
        });
      }
    });

    it('refuses the name of another subject, but accepts its own', async () => {
      await newSubject('Đã có tên này');
      const subject = await newSubject('Sẽ đổi tên');
      const res = await update(subject.id, { name: 'Đã có tên này' }).expect(
        409,
      );
      expect(res.body).toMatchObject(errorOf('CONFLICT'));
      await update(subject.id, { name: 'Sẽ đổi tên' }).expect(200);
    });

    it('refuses a code that is taken', async () => {
      const { code } = await newSubject('Giữ mã');
      const subject = await newSubject('Muốn lấy mã');
      const res = await update(subject.id, { code }).expect(409);
      expect(res.body).toMatchObject(errorOf('CONFLICT'));
    });

    it('locks the code once the subject has a resource, even a pending one', async () => {
      const subject = await newSubject('Khóa mã');
      await addResource(subject.id, 'EXAM', 'PENDING');

      const res = await update(subject.id, { code: newCode() }).expect(409);
      expect(res.body).toMatchObject(errorOf('INVALID_STATE'));
      // The same code is no change, and other fields stay editable.
      await update(subject.id, { code: subject.code, kind: 'BOTH' }).expect(
        200,
      );
    });

    it('locks the faculty once a resource of the subject has a lecturer', async () => {
      const subject = await newSubject('Khóa khoa');
      const move = () => update(subject.id, { facultyId: otherFaculty.id });
      const lecturer = await prisma.lecturer.create({
        data: { facultyId: faculty.id, name: 'GV khóa khoa' },
      });
      await addResource(subject.id, 'EXAM', 'REJECTED', lecturer.id);

      const res = await move().expect(409);
      expect(res.body).toMatchObject(errorOf('INVALID_STATE'));
      // The same faculty is no change, and other fields stay editable.
      const same = await update(subject.id, {
        facultyId: faculty.id,
        name: 'Khóa khoa mới',
      }).expect(200);
      expect(same.body).toMatchObject({
        data: { facultyId: faculty.id, name: 'Khóa khoa mới' },
      });
    });

    it('moves a subject whose resources have no lecturer, but not with a new code', async () => {
      const subject = await newSubject('Chuyển khoa');
      await addResource(subject.id, 'EXAM', 'PENDING');
      const change = { facultyId: otherFaculty.id };

      await update(subject.id, { ...change, code: newCode() }).expect(409);
      const res = await update(subject.id, change).expect(200);
      expect(res.body).toMatchObject({ data: change });
    });

    it('refuses an empty body, an unknown faculty and unknown ids', async () => {
      const subject = await newSubject('Sửa sai');
      await update(subject.id, {}).expect(400);
      await update(subject.id, { facultyId: randomUUID() }).expect(400);
      await update('not-a-uuid', { name: 'X' }).expect(400);
      const res = await update(randomUUID(), { name: 'X' }).expect(404);
      expect(res.body).toMatchObject(errorOf('NOT_FOUND'));
    });
  });

  describe('browsing', () => {
    let own: SubjectBody;
    let shared: SubjectBody;
    let foreign: SubjectBody;

    const listIds = async (query = '') => {
      const res = await get(
        `/faculties/${faculty.slug}/subjects${query}`,
      ).expect(200);
      return dataOf<SubjectBody[]>(res).map((s) => s.id);
    };

    beforeAll(async () => {
      own = await newSubject('Đồ họa máy tính', { kind: 'PRACTICAL' });
      shared = await newSubject('An toàn lao động', { facultyId: general.id });
      foreign = await newSubject('Môn khoa khác', {
        facultyId: otherFaculty.id,
      });
    });

    it('lists own subjects first, then shared ones, never those of another faculty', async () => {
      const ids = await listIds();
      expect(ids).toContain(own.id);
      expect(ids).not.toContain(foreign.id);
      expect(ids.indexOf(shared.id)).toBeGreaterThan(ids.indexOf(own.id));
    });

    it('searches name and code without accents or case', async () => {
      expect(await listIds('?q=DO%20HOA')).toEqual([own.id]);
      expect(await listIds(`?q=${own.code.toLowerCase()}`)).toEqual([own.id]);
      expect(await listIds('?q=khong-co-mon-nay')).toEqual([]);
    });

    it('filters by kind', async () => {
      const ids = await listIds('?kind=PRACTICAL');
      expect(ids).toContain(own.id);
      expect(ids).not.toContain(shared.id);
    });

    it('refuses wrong filters and unknown faculties', async () => {
      const path = `/faculties/${faculty.slug}/subjects`;
      await get(`${path}?kind=OTHER`).expect(400);
      await get(`${path}?q=${'a'.repeat(101)}`).expect(400);
      await get(`${path}?page=1`).expect(400);
      for (const slug of [`khong-co-${key}`, 'A%00B']) {
        const res = await get(`/faculties/${slug}/subjects`).expect(404);
        expect(res.body).toMatchObject(errorOf('NOT_FOUND'));
      }
    });

    it('refuses unknown and malformed subject ids', async () => {
      await get(`/subjects/${randomUUID()}`).expect(404);
      await get('/subjects/abc').expect(400);
    });
  });

  it('counts approved resources only', async () => {
    const subject = await newSubject('Đếm đề', { facultyId: general.id });
    const empty = await newSubject('Chưa có gì', { facultyId: general.id });
    for (const [type, status] of [
      ['EXAM', 'APPROVED'],
      ['EXAM', 'APPROVED'],
      ['EXAM', 'PENDING'],
      ['EXAM', 'REJECTED'],
      ['EXAM', 'REMOVED'],
      ['DOCUMENT', 'APPROVED'],
      ['LAB', 'PENDING'],
    ] as const) {
      await addResource(subject.id, type, status);
    }

    const list = await get(`/faculties/${general.slug}/subjects`).expect(200);
    const counts = new Map(
      dataOf<SubjectBody[]>(list).map((s) => [s.id, s.examCount]),
    );
    expect(counts.get(subject.id)).toBe(2);
    expect(counts.get(empty.id)).toBe(0);

    const detail = await get(`/subjects/${subject.id}`).expect(200);
    expect(detail.body).toMatchObject({
      data: {
        id: subject.id,
        faculty: { id: general.id, isGeneral: true },
        counts: { exam: 2, document: 1, lab: 0 },
      },
    });

    // Shared exams count for the shared faculty, not for the others.
    const faculties = dataOf<{ id: string; examCount: number }[]>(
      await get('/faculties').expect(200),
    );
    const examCount = (id: string) =>
      faculties.find((f) => f.id === id)?.examCount;
    expect(examCount(general.id)).toBe(2);
    expect(examCount(otherFaculty.id)).toBe(0);
  });
});
