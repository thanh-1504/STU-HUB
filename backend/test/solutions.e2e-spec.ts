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
import type {
  ResourceStatus,
  ResourceType,
  SolutionSource,
  SolutionStatus,
  UserRole,
} from '../src/generated/prisma/enums';
import { FakeJobs } from './fake-jobs';
import { FakeScanner } from './fake-scanner';
import { FakeStorage } from './fake-storage';

const PASSWORD = 'matkhau1!';
const HOUR = 60 * 60 * 1000;

interface Account {
  id: string;
  token: string;
}
interface Item {
  id: string;
  status: string;
  score: number;
  updatedAt: string;
}
interface QueueItem {
  targetType: string;
  resource: { id: string } | null;
  solution: { id: string; excerpt: string } | null;
}
interface SeedOptions {
  author?: Account;
  resourceId?: string;
  status?: SolutionStatus;
  source?: SolutionSource;
  score?: number;
  createdAt?: Date;
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Solutions, votes and their moderation (e2e)', () => {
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
  let student: Account;
  let other: Account;
  let moderator: Account;
  let admin: Account;
  let examId: string;

  const http = () => request(app.getHttpServer());
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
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
  ) {
    const res = await pending;
    expect([res.status, res.body]).toMatchObject([
      status,
      { success: false, error: { code } },
    ]);
  }

  async function newAccount(
    role: UserRole = 'USER',
    isTrusted = false,
  ): Promise<Account> {
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: `${role} ${key}`,
        role,
        isTrusted,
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

  async function newResource(
    status: ResourceStatus = 'APPROVED',
    type: ResourceType = 'EXAM',
  ) {
    const row = await prisma.resource.create({
      data: {
        type,
        subjectId,
        title: 'Đề cuối kỳ',
        academicYear: 2024,
        status,
      },
    });
    return row.id;
  }

  /** A solution as the API leaves it: an open review while PENDING. */
  async function seed(options: SeedOptions = {}) {
    const status = options.status ?? 'PENDING';
    const source = options.source ?? 'COMMUNITY';
    const createdAt = options.createdAt ?? new Date();
    const row = await prisma.solution.create({
      data: {
        resourceId: options.resourceId ?? examId,
        authorId: source === 'AI' ? null : (options.author ?? student).id,
        source,
        status,
        contentMd: 'Lời giải mẫu',
        score: options.score ?? 0,
        createdAt,
        ...(status === 'PENDING' &&
          source === 'COMMUNITY' && { reviews: { create: { createdAt } } }),
      },
    });
    return row.id;
  }

  const rowOf = (id: string) =>
    prisma.solution.findUniqueOrThrow({
      where: { id },
      include: { reviews: { orderBy: { createdAt: 'asc' } }, votes: true },
    });
  /** Approves the version that is in the database now, as after opening the detail. */
  async function approve(id: string, account = moderator) {
    const { updatedAt } = await rowOf(id);
    return send('post', `/mod/solutions/${id}/approve`, account, {
      updatedAt: updatedAt.toISOString(),
    });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(new FakeStorage())
      .overrideProvider(ClamavService)
      .useValue(new FakeScanner())
      .overrideProvider(JobsService)
      .useValue(new FakeJobs())
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();

    const faculty = await prisma.faculty.create({
      data: { code: `SO-${key}`, name: 'Test SO', slug: `so-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: {
        facultyId,
        code: `S1-${key}`.toUpperCase(),
        name: 'Môn S1',
        slug: 'mon-s1',
        kind: 'BOTH',
      },
    });
    subjectId = subject.id;
    [student, other, moderator, admin] = await Promise.all([
      newAccount(),
      newAccount(),
      newAccount('MODERATOR'),
      newAccount('ADMIN'),
    ]);
    examId = await newResource();
  });

  afterAll(async () => {
    await app.close();
    await prisma.resource.deleteMany({ where: { subjectId } });
    await prisma.subject.deleteMany({ where: { facultyId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('POST /resources/:id/solutions', () => {
    it('creates a PENDING solution with one open review, hidden from others', async () => {
      const res = await send(
        'post',
        `/resources/${examId}/solutions`,
        student,
        {
          contentMd: '  **Câu 1.**\n\tx = 2  ',
        },
      ).expect(201);
      const { id } = dataOf<Item>(res);
      expect(dataOf<object>(res)).toEqual({
        id,
        resourceId: examId,
        resource: { id: examId, title: 'Đề cuối kỳ' },
        source: 'COMMUNITY',
        status: 'PENDING',
        contentMd: '**Câu 1.**\n\tx = 2',
        score: 0,
        images: [],
        rejectionReason: null,
        removalReason: null,
        createdAt: expect.any(String) as unknown,
      });
      expect((await rowOf(id)).reviews).toMatchObject([{ decision: null }]);

      await expectError(send('get', `/solutions/${id}`), 404, 'NOT_FOUND');
      const list = await send('get', `/resources/${examId}/solutions`);
      expect(dataOf<Item[]>(list).map((s) => s.id)).not.toContain(id);
    });

    it('is only for public exams and labs, and signed-in users', async () => {
      const body = { contentMd: 'x' };
      const post = (id: string, account?: Account) =>
        send('post', `/resources/${id}/solutions`, account, body);
      const author = await newAccount(); // the hourly limit counts refused requests too
      await post(await newResource('APPROVED', 'LAB'), author).expect(201);
      const document = await newResource('APPROVED', 'DOCUMENT');
      await expectError(post(document, author), 409, 'INVALID_STATE');
      for (const status of ['PENDING', 'REMOVED'] as const) {
        const hidden = await newResource(status);
        await expectError(post(hidden, author), 404, 'NOT_FOUND');
      }
      await expectError(post(randomUUID(), author), 404, 'NOT_FOUND');
      await expectError(post(examId), 401, 'UNAUTHENTICATED');
    });

    it('checks the content, and allows 10 per hour', async () => {
      const author = await newAccount();
      const path = `/resources/${examId}/solutions`;
      for (const body of [
        {},
        { contentMd: '  \n ' },
        { contentMd: 'x'.repeat(20_001) },
        { contentMd: 'a\u0000b' },
        { contentMd: 'x', status: 'APPROVED' },
      ]) {
        await expectError(
          send('post', path, author, body),
          400,
          'VALIDATION_FAILED',
        );
      }
      const longest = { contentMd: 'ề'.repeat(20_000) };
      for (let i = 0; i < 5; i++) {
        await send('post', path, author, longest).expect(201);
      }
      await expectError(
        send('post', path, author, longest),
        429,
        'RATE_LIMITED',
      );
    });
  });

  describe('public reads', () => {
    it('sorts by score, then community before AI, then oldest', async () => {
      const resourceId = await newResource();
      const at = (hours: number) => new Date(Date.now() - hours * HOUR);
      const base = { resourceId, status: 'APPROVED' } as const;
      const ai = await seed({ ...base, source: 'AI', createdAt: at(9) });
      const newer = await seed({ ...base, createdAt: at(1) });
      const older = await seed({ ...base, createdAt: at(5) });
      const best = await seed({ ...base, score: 3 });
      for (const status of ['PENDING', 'REJECTED', 'REMOVED'] as const) {
        await seed({ resourceId, status });
      }
      const path = `/resources/${resourceId}/solutions`;
      const res = await send('get', path).expect(200);
      expect(dataOf<Item[]>(res).map((s) => s.id)).toEqual([
        best,
        older,
        newer,
        ai,
      ]);
      expect(dataOf<object[]>(res)[3]).toMatchObject({
        source: 'AI',
        author: null,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/@example|authorId|status/);

      const page = await send('get', `${path}?page=2&pageSize=3`).expect(200);
      expect(page.body).toMatchObject({
        data: [{ id: ai }],
        meta: { total: 4 },
      });
    });

    it('hides solutions together with their resource', async () => {
      const resourceId = await newResource();
      const id = await seed({ resourceId, status: 'APPROVED' });
      await send('get', `/solutions/${id}`).expect(200);
      await prisma.resource.update({
        where: { id: resourceId },
        data: { status: 'REMOVED' },
      });
      await expectError(send('get', `/solutions/${id}`), 404, 'NOT_FOUND');
      await expectError(
        send('get', `/resources/${resourceId}/solutions`),
        404,
        'NOT_FOUND',
      );
      await expectError(
        send('put', `/solutions/${id}/vote`, other, { value: 1 }),
        404,
        'NOT_FOUND',
      );
      await expectError(
        send('get', `/resources/${resourceId}/my-votes`, other),
        404,
        'NOT_FOUND',
      );
      await expectError(
        send('patch', `/solutions/${id}`, student, { contentMd: 'x' }),
        409,
        'INVALID_STATE',
      );
    });
  });

  describe('PATCH /solutions/:id', () => {
    const edit = (id: string, account: Account, contentMd = 'Bản đã sửa') =>
      send('patch', `/solutions/${id}`, account, { contentMd });

    it('keeps the open review of a pending solution and clears its AI score', async () => {
      const id = await seed();
      await prisma.moderationReview.updateMany({
        where: { solutionId: id },
        data: { aiRiskLevel: 'LOW', aiRiskScore: 5, aiReasons: ['x'] },
      });
      await edit(id, student).expect(200);
      const row = await rowOf(id);
      expect(row.contentMd).toBe('Bản đã sửa');
      expect(row.reviews).toMatchObject([
        {
          decision: null,
          aiRiskLevel: null,
          aiRiskScore: null,
          aiReasons: null,
        },
      ]);
    });

    it('hides an approved solution, opens a new review and keeps the votes', async () => {
      const id = await seed();
      expect((await approve(id)).status).toBe(200);
      await send('put', `/solutions/${id}/vote`, other, { value: 1 }).expect(
        200,
      );
      const res = await edit(id, student).expect(200);
      expect(dataOf<Item>(res)).toMatchObject({ status: 'PENDING', score: 1 });
      await expectError(send('get', `/solutions/${id}`), 404, 'NOT_FOUND');
      expect((await rowOf(id)).reviews.map((r) => r.decision)).toEqual([
        'APPROVED',
        null,
      ]);
      expect((await approve(id)).status).toBe(200);
      const again = await send('get', `/solutions/${id}`).expect(200);
      expect(dataOf<object>(again)).toMatchObject({
        contentMd: 'Bản đã sửa',
        score: 1,
      });
    });

    it('sends a rejected solution back to review without its old reason', async () => {
      const id = await seed();
      await send('post', `/mod/solutions/${id}/reject`, moderator, {
        reason: 'Thiếu câu 3',
      }).expect(200);
      const mine = async () =>
        dataOf<Item[]>(
          await send('get', '/me/solutions?pageSize=50', student),
        ).find((item) => item.id === id);
      expect(await mine()).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Thiếu câu 3',
      });
      await edit(id, student).expect(200);
      expect(await mine()).toMatchObject({
        status: 'PENDING',
        rejectionReason: null,
      });
    });

    it('opens one review when two edits arrive together', async () => {
      for (let round = 0; round < 5; round++) {
        const id = await seed({ status: 'APPROVED' });
        await Promise.all([edit(id, student, 'a'), edit(id, student, 'b')]);
        expect((await rowOf(id)).reviews).toHaveLength(1);
      }
    });

    it('is for the author only, and not once removed', async () => {
      const pending = await seed();
      await expectError(edit(pending, other), 404, 'NOT_FOUND');
      await expectError(edit(pending, admin), 404, 'NOT_FOUND');
      const approved = await seed({ status: 'APPROVED' });
      await expectError(edit(approved, other), 403, 'FORBIDDEN');
      const removed = await seed({ status: 'REMOVED' });
      await expectError(edit(removed, student), 409, 'INVALID_STATE');
    });

    it('allows 10 edits per solution per day; refused strangers do not count', async () => {
      const id = await seed();
      for (let i = 0; i < 3; i++) await edit(id, other).expect(404);
      for (let i = 0; i < 10; i++) await edit(id, student, `${i}`).expect(200);
      await expectError(edit(id, student), 429, 'RATE_LIMITED');
      expect((await rowOf(id)).contentMd).toBe('9');
    });
  });

  describe('DELETE /solutions/:id', () => {
    const remove = (id: string, account: Account) =>
      send('delete', `/solutions/${id}`, account);

    it('hides an approved solution and deletes an unpublished one', async () => {
      const approved = await seed({ status: 'APPROVED' });
      await remove(approved, student).expect(200);
      expect(await rowOf(approved)).toMatchObject({
        status: 'REMOVED',
        removedById: student.id,
        removalReason: null,
      });
      const detail = await send('get', `/mod/solutions/${approved}`, moderator);
      expect(dataOf<object>(detail)).toMatchObject({
        removal: { reason: null, removedBy: { id: student.id } },
      });
      await expectError(remove(approved, student), 409, 'INVALID_STATE');

      for (const status of ['PENDING', 'REJECTED'] as const) {
        const id = await seed({ status });
        await remove(id, student).expect(200);
        expect(await prisma.solution.count({ where: { id } })).toBe(0);
      }
    });

    it('hides a solution that is being approved at that moment', async () => {
      const id = await seed();
      let removal: Promise<request.Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.solution.update({
          where: { id },
          data: { status: 'APPROVED' },
        });
        removal = Promise.resolve(remove(id, student));
        // Until the approval commits, the removal waits for the row.
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      expect((await removal)?.status).toBe(200);
      expect((await rowOf(id)).status).toBe('REMOVED');
    });

    it('is for the author only', async () => {
      await expectError(remove(await seed(), other), 404, 'NOT_FOUND');
      const approved = await seed({ status: 'APPROVED' });
      await expectError(remove(approved, moderator), 403, 'FORBIDDEN');
    });
  });

  it('GET /me/solutions lists only the caller’s, by status', async () => {
    const author = await newAccount();
    const id = await seed({ author });
    await seed({ author, status: 'APPROVED' });
    const all = await send('get', '/me/solutions', author).expect(200);
    expect(all.body).toMatchObject({ meta: { total: 2 } });
    const res = await send('get', '/me/solutions?status=PENDING', author);
    expect(dataOf<object[]>(res)).toMatchObject([
      { id, resource: { id: examId, title: 'Đề cuối kỳ' } },
    ]);
    await send('get', '/me/solutions').expect(401);
    await send('get', '/me/solutions?status=X', author).expect(400);
  });

  describe('votes', () => {
    const vote = (id: string, account: Account, value: unknown) =>
      send('put', `/solutions/${id}/vote`, account, { value });

    it('casts, repeats, changes and withdraws, own solution included', async () => {
      const id = await seed({ status: 'APPROVED' });
      const result = async (pending: PromiseLike<request.Response>) => {
        const res = await pending;
        expect(res.status).toBe(200);
        return dataOf<object>(res);
      };
      expect(await result(vote(id, student, 1))).toEqual({
        score: 1,
        myVote: 1,
      });
      expect(await result(vote(id, other, 1))).toEqual({ score: 2, myVote: 1 });
      expect(await result(vote(id, other, 1))).toEqual({ score: 2, myVote: 1 });
      expect(await result(vote(id, other, -1))).toEqual({
        score: 0,
        myVote: -1,
      });
      const mine = await send('get', `/resources/${examId}/my-votes`, other);
      expect(dataOf<object[]>(mine)).toContainEqual({
        solutionId: id,
        value: -1,
      });
      for (let i = 0; i < 2; i++) {
        expect(
          await result(send('delete', `/solutions/${id}/vote`, other)),
        ).toEqual({ score: 1, myVote: null });
      }
    });

    it('refuses other values, guests and hidden solutions', async () => {
      const id = await seed({ status: 'APPROVED' });
      for (const value of [0, 2, '1', null]) {
        await expectError(vote(id, other, value), 400, 'VALIDATION_FAILED');
      }
      await send('put', `/solutions/${id}/vote`, undefined, {
        value: 1,
      }).expect(401);
      await send('get', `/resources/${examId}/my-votes`).expect(401);
      await expectError(vote(await seed(), student, 1), 404, 'NOT_FOUND');
      await expectError(vote(randomUUID(), student, 1), 404, 'NOT_FOUND');
    });

    it('keeps the score right when votes arrive together', async () => {
      const id = await seed({ status: 'APPROVED' });
      const voters = [student, other, moderator, admin];
      await Promise.all(
        voters.flatMap((voter) => [
          vote(id, voter, 1),
          vote(id, voter, -1),
          vote(id, voter, 1),
          send('delete', `/solutions/${id}/vote`, voter),
        ]),
      );
      const { score, votes } = await rowOf(id);
      expect(score).toBe(votes.reduce((sum, v) => sum + v.value, 0));

      await Promise.all(voters.map((voter) => vote(id, voter, 1)));
      expect((await rowOf(id)).score).toBe(4);
    });

    it('keeps the score right while the solution is edited or removed', async () => {
      const edit = (id: string) =>
        send('patch', `/solutions/${id}`, student, { contentMd: 'Mới' });
      const remove = (id: string) =>
        send('post', `/mod/solutions/${id}/remove`, moderator, { reason: 'x' });
      for (const change of [edit, remove]) {
        const id = await seed({ status: 'APPROVED' });
        const [changed] = await Promise.all([
          change(id),
          ...[student, other, moderator, admin].map((v) => vote(id, v, 1)),
        ]);
        expect(changed.status).toBe(200);
        const { score, votes } = await rowOf(id);
        expect(score).toBe(votes.length);
      }
    });
  });

  describe('moderation', () => {
    it('is for moderators and admins only', async () => {
      const id = await seed();
      await send('get', `/mod/solutions/${id}`).expect(401);
      await send('get', `/mod/solutions/${id}`, student).expect(403);
      for (const action of ['approve', 'reject', 'remove']) {
        await expectError(
          send('post', `/mod/solutions/${id}/${action}`, student, {}),
          403,
          'FORBIDDEN',
        );
      }
    });

    it('puts resources and solutions in one queue: trusted first, then oldest', async () => {
      const trusted = await newAccount('USER', true);
      const at = (hours: number) => new Date(Date.now() - hours * HOUR);
      const oldest = await prisma.resource.create({
        data: {
          type: 'EXAM',
          subjectId,
          title: 'Đề chờ duyệt',
          academicYear: 2024,
          reviews: { create: { createdAt: at(90) } },
        },
      });
      const middle = await seed({ createdAt: at(80) });
      const first = await seed({ author: trusted, createdAt: at(1) });
      const hidden = await seed({ resourceId: await newResource('REMOVED') });

      const queue = async (query = '') =>
        dataOf<QueueItem[]>(
          await send('get', `/mod/queue?pageSize=50${query}`, moderator).expect(
            200,
          ),
        );
      const items = await queue();
      const ids = items.map((i) => (i.solution ?? i.resource)?.id);
      const places = [first, oldest.id, middle].map((id) => ids.indexOf(id));
      expect(places).not.toContain(-1);
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect(ids).not.toContain(hidden);
      expect(items[places[2]]).toMatchObject({
        targetType: 'SOLUTION',
        resource: null,
        solution: {
          excerpt: 'Lời giải mẫu',
          resourceTitle: 'Đề cuối kỳ',
          author: { id: student.id, isTrusted: false },
        },
      });
      const only = await queue('&targetType=SOLUTION');
      expect(only.every((i) => i.targetType === 'SOLUTION')).toBe(true);
      expect(only.map((i) => i.solution?.id)).toContain(first);
      expect(JSON.stringify(items)).not.toContain('@example');
    });

    it('shows the detail without internal fields', async () => {
      const id = await seed();
      const res = await send('get', `/mod/solutions/${id}`, moderator);
      expect(dataOf<object>(res)).toMatchObject({
        id,
        status: 'PENDING',
        resource: { id: examId, type: 'EXAM', status: 'APPROVED' },
        author: { id: student.id },
        reviews: [{ decision: null }],
        removal: null,
      });
      expect(JSON.stringify(res.body)).not.toContain('@example');
      await send('get', `/mod/solutions/${randomUUID()}`, moderator).expect(
        404,
      );
    });

    it('refuses the version before an edit', async () => {
      const id = await seed();
      const seen = (await rowOf(id)).updatedAt.toISOString();
      await send('patch', `/solutions/${id}`, student, {
        contentMd: 'Quảng cáo',
      }).expect(200);
      await expectError(
        send('post', `/mod/solutions/${id}/approve`, moderator, {
          updatedAt: seen,
        }),
        409,
        'INVALID_STATE',
      );
      expect(await rowOf(id)).toMatchObject({
        status: 'PENDING',
        reviews: [{ decision: null }],
      });
    });

    it('refuses own solutions, and solutions of a hidden resource', async () => {
      const own = await seed({ author: moderator });
      await expectError(approve(own), 403, 'FORBIDDEN');
      await expectError(
        send('post', `/mod/solutions/${own}/reject`, moderator, {
          reason: 'x',
        }),
        403,
        'FORBIDDEN',
      );
      const hidden = await seed({ resourceId: await newResource('REMOVED') });
      await expectError(approve(hidden), 409, 'INVALID_STATE');
    });

    it('never approves or rejects an AI solution that is being written', async () => {
      const id = await seed({ source: 'AI', resourceId: await newResource() });
      await expectError(approve(id), 409, 'INVALID_STATE');
      await expectError(
        send('post', `/mod/solutions/${id}/reject`, moderator, { reason: 'x' }),
        409,
        'INVALID_STATE',
      );
    });

    it('lets only one of two simultaneous decisions win', async () => {
      for (let round = 0; round < 5; round++) {
        const id = await seed();
        const results = await Promise.all([
          approve(id, moderator),
          send('post', `/mod/solutions/${id}/reject`, admin, { reason: 'Sai' }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const { status, reviews } = await rowOf(id);
        expect(reviews).toHaveLength(1);
        expect(reviews[0].decision).toBe(status);
      }
    });

    it('never publishes an edit that races with the approval', async () => {
      for (let round = 0; round < 5; round++) {
        const id = await seed();
        await Promise.all([
          approve(id),
          send('patch', `/solutions/${id}`, student, { contentMd: 'Mới' }),
        ]);
        const { status, contentMd, reviews } = await rowOf(id);
        expect([status, contentMd]).toEqual(['PENDING', 'Mới']);
        expect(reviews.filter((r) => r.decision === null)).toHaveLength(1);
      }
    });

    it('removes a published solution with a reason, AI included', async () => {
      const reason = 'Nội dung quảng cáo';
      const remove = (id: string) =>
        send('post', `/mod/solutions/${id}/remove`, moderator, { reason });
      const id = await seed({ status: 'APPROVED' });
      const res = await remove(id).expect(200);
      expect(dataOf<object>(res)).toMatchObject({
        status: 'REMOVED',
        removal: { reason, removedBy: { id: moderator.id } },
      });
      await expectError(send('get', `/solutions/${id}`), 404, 'NOT_FOUND');
      const mine = await send('get', '/me/solutions?status=REMOVED', student);
      expect(dataOf<object[]>(mine)).toContainEqual(
        expect.objectContaining({ id, removalReason: reason }),
      );
      await expectError(remove(id), 409, 'INVALID_STATE');
      await expectError(remove(await seed()), 409, 'INVALID_STATE');
      await expectError(remove(randomUUID()), 404, 'NOT_FOUND');
      const ai = await seed({
        source: 'AI',
        status: 'APPROVED',
        resourceId: await newResource(),
      });
      await remove(ai).expect(200);
    });
  });
});
