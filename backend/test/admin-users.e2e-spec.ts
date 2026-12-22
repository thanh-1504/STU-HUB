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

const PASSWORD = 'matkhau1!';

interface Account {
  id: string;
  token: string;
}
interface User {
  id: string;
  email: string;
}

/** Works only on accounts made here; afterAll deletes exactly those. */
describe('Admin users (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID().slice(0, 8);
  const emails: string[] = [];
  let student: Account;
  let moderator: Account;
  let admin: Account;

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

  const login = (email: string) =>
    http().post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

  async function newUser(
    data: { displayName?: string; role?: UserRole; verified?: boolean } = {},
  ) {
    const { verified = true, ...rest } = data;
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: `Người ${key}`,
        emailVerifiedAt: verified ? new Date() : null,
        ...rest,
      },
    });
    return { id: user.id, email };
  }

  async function newAccount(role: UserRole = 'USER') {
    const user = await newUser({ role });
    const res = await login(user.email).expect(200);
    const { accessToken: token } = dataOf<{ accessToken: string }>(res);
    return { ...user, token, cookie: cookieOf(res) };
  }

  const change = (id: string, body: object, account: Account = admin) =>
    send('patch', `/admin/users/${id}`, account, body);
  const search = async (query: Record<string, string>) => {
    const params = new URLSearchParams(query).toString();
    const res = await send('get', `/admin/users?${params}`, admin).expect(200);
    return dataOf<User[]>(res).map((user) => user.id);
  };
  const stateOf = (id: string) =>
    prisma.user.findUniqueOrThrow({
      where: { id },
      select: { role: true, status: true, isTrusted: true },
    });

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
    student = await newAccount();
    moderator = await newAccount('MODERATOR');
    admin = await newAccount('ADMIN');
  });

  afterAll(async () => {
    await app?.close();
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  it('is for admins only', async () => {
    const path = '/admin/users';
    await expectError(send('get', path), 401, 'UNAUTHENTICATED');
    for (const account of [student, moderator]) {
      await expectError(send('get', path, account), 403, 'FORBIDDEN');
      await expectError(
        change(admin.id, { status: 'BANNED' }, account),
        403,
        'FORBIDDEN',
      );
    }
  });

  describe('GET /admin/users', () => {
    it('finds people by email, by name without accents and by id', async () => {
      const name = `Nguyễn Đức ${key}`;
      const { id, email } = await newUser({ displayName: name });
      for (const q of [
        email.toUpperCase(),
        `nguyen duc ${key}`,
        `NGUYỄN ĐỨC ${key}`,
        id,
      ]) {
        expect(await search({ q })).toEqual([id]);
      }
      // Not wildcards.
      expect(await search({ q: `nguyen%${key}` })).toEqual([]);
      expect(await search({ q: randomUUID() })).toEqual([]);

      const res = await send('get', `/admin/users?q=${id}`, admin).expect(200);
      expect(res.body).toMatchObject({ meta: { total: 1 } });
      expect(dataOf(res)).toEqual([
        {
          id,
          email,
          displayName: name,
          role: 'USER',
          status: 'ACTIVE',
          isTrusted: false,
          emailVerified: true,
          faculty: null,
          createdAt: expect.any(String) as unknown,
        },
      ]);
    });

    it('filters by role and status, newest first, by page', async () => {
      const tag = randomUUID().slice(0, 8);
      const displayName = `Lọc ${tag}`;
      const old = await newUser({ displayName });
      const mod = await newUser({ displayName, role: 'MODERATOR' });
      const recent = await newUser({ displayName });
      await change(old.id, { status: 'BANNED' }).expect(200);
      expect(await search({ q: tag })).toEqual([recent.id, mod.id, old.id]);
      expect(await search({ q: tag, role: 'MODERATOR' })).toEqual([mod.id]);
      expect(await search({ q: tag, status: 'BANNED' })).toEqual([old.id]);
      expect(await search({ q: tag, page: '2', pageSize: '1' })).toEqual([
        mod.id,
      ]);
      await expectError(
        send('get', '/admin/users?role=BOSS', admin),
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('PATCH /admin/users/:id', () => {
    it('bans at once: no writes, no refresh, no sign-in', async () => {
      const person = await newAccount('MODERATOR');
      const res = await change(person.id, { status: 'BANNED' }).expect(200);
      expect(dataOf(res)).toMatchObject({ id: person.id, status: 'BANNED' });
      await expectError(
        send('patch', '/me', person, { displayName: 'Tên mới' }),
        403,
        'ACCOUNT_BANNED',
      );
      await expectError(
        send('get', '/mod/queue', person),
        403,
        'ACCOUNT_BANNED',
      );
      await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', person.cookie)
        .expect(401);
      await expectError(login(person.email), 403, 'ACCOUNT_BANNED');
      const active = await prisma.refreshToken.count({
        where: { userId: person.id, revokedAt: null },
      });
      expect(active).toBe(0);

      // One that a sign-in saved just after the ban.
      await prisma.refreshToken.updateMany({
        where: { userId: person.id },
        data: { revokedAt: null },
      });
      // Unbanning gives the role back, not the old sessions.
      await change(person.id, { status: 'ACTIVE' }).expect(200);
      await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', person.cookie)
        .expect(401);
      await login(person.email).expect(200);
      expect((await stateOf(person.id)).role).toBe('MODERATOR');
    });

    it('changes role and trust at once, without ending the session', async () => {
      const person = await newAccount();
      await change(person.id, { role: 'MODERATOR', isTrusted: true }).expect(
        200,
      );
      expect(await stateOf(person.id)).toEqual({
        role: 'MODERATOR',
        status: 'ACTIVE',
        isTrusted: true,
      });
      await send('get', '/mod/queue', person).expect(200);
      await change(person.id, { role: 'USER' }).expect(200);
      await expectError(send('get', '/mod/queue', person), 403, 'FORBIDDEN');
      expect((await stateOf(person.id)).isTrusted).toBe(true);
      await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', person.cookie)
        .expect(200);
    });

    it('refuses empty and unknown input, and unknown people', async () => {
      const { id } = await newUser();
      await change(id.toUpperCase(), { isTrusted: true }).expect(200);
      for (const body of [
        {},
        { role: 'BOSS' },
        { isTrusted: 'yes' },
        { email: 'x@example.com' },
      ]) {
        await expectError(change(id, body), 400, 'VALIDATION_FAILED');
      }
      await expectError(
        change(randomUUID(), { status: 'BANNED' }),
        404,
        'NOT_FOUND',
      );
    });

    it('never lets admins change themselves', async () => {
      for (const body of [
        { role: 'USER' },
        { status: 'BANNED' },
        { isTrusted: true },
      ]) {
        await expectError(change(admin.id, body), 403, 'FORBIDDEN');
      }
      await expectError(
        change(admin.id.toUpperCase(), { role: 'USER' }),
        403,
        'FORBIDDEN',
      );
      expect(await stateOf(admin.id)).toMatchObject({
        role: 'ADMIN',
        status: 'ACTIVE',
      });
    });

    it('does not promote or trust an unverified account, but can ban it', async () => {
      const { id } = await newUser({ verified: false });
      for (const body of [{ role: 'MODERATOR' }, { isTrusted: true }]) {
        await expectError(change(id, body), 409, 'INVALID_STATE');
      }
      await change(id, { status: 'BANNED' }).expect(200);
    });

    it.each([{ role: 'USER' }, { status: 'BANNED' }])(
      'keeps one of two admins who send %j to each other at once',
      async (body) => {
        for (let i = 0; i < 5; i++) {
          const [a, b] = [await newAccount('ADMIN'), await newAccount('ADMIN')];
          const results = await Promise.all([
            change(a.id, body, b),
            change(b.id, body, a),
          ]);
          expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
          const states = await Promise.all([stateOf(a.id), stateOf(b.id)]);
          const left = states.filter(
            (s) => s.role === 'ADMIN' && s.status === 'ACTIVE',
          );
          expect(left).toHaveLength(1);
        }
      },
    );
  });
});
