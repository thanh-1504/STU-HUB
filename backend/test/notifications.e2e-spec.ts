import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { ClamavService } from '../src/core/antivirus/clamav.service';
import { JobsService } from '../src/core/jobs/jobs.service';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { SOCKET_PATH } from '../src/core/realtime/realtime.constants';
import { StorageService } from '../src/core/storage/storage.service';
import { MAX_SOCKETS_PER_USER } from '../src/features/notifications/notifications.constants';
import { UsersService } from '../src/features/users/users.service';
import { PrismaClient } from '../src/generated/prisma/client';
import type {
  ResourceStatus,
  SolutionStatus,
  UserRole,
} from '../src/generated/prisma/enums';
import { FakeJobs } from './fake-jobs';
import { FakeScanner } from './fake-scanner';
import { FakeStorage } from './fake-storage';

const PASSWORD = 'matkhau1!';
const CHANGED = 'notifications:changed';

interface Account {
  id: string;
  email: string;
  token: string;
}
interface Item {
  id: string;
  type: string;
  count: number;
  reason: string | null;
  resource: { id: string; title: string };
  solutionId: string | null;
  commentId: string | null;
  isRead: boolean;
  createdAt: string;
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Notifications (e2e)', () => {
  let app: NestExpressApplication;
  const jobs = new FakeJobs();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID().slice(0, 8);
  const emails: string[] = [];
  const sockets: Socket[] = [];
  let url: string;
  let facultyId: string;
  let subjectId: string;
  let uploader: Account;
  let author: Account;
  let reader: Account;
  let moderator: Account;

  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    account?: Account,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    if (account) void req.auth(account.token, { type: 'bearer' });
    return body ? req.send(body) : req;
  };
  async function expectError(
    pending: PromiseLike<request.Response>,
    status: number,
    code: string,
  ) {
    const res = await pending;
    expect([res.status, res.body]).toMatchObject([status, { error: { code } }]);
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
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    const { accessToken } = dataOf<{ accessToken: string }>(res);
    return { id: user.id, email, token: accessToken };
  }

  async function newResource(
    status: ResourceStatus = 'APPROVED',
    options: { infected?: boolean; uploaderId?: string } = {},
  ) {
    return prisma.resource.create({
      data: {
        type: 'EXAM',
        subjectId,
        uploaderId: options.uploaderId ?? uploader.id,
        title: 'Đề cuối kỳ',
        academicYear: 2024,
        status,
        files: {
          create: {
            r2Key: `resources/${randomUUID()}/a.pdf`,
            originalName: 'a.pdf',
            mimeType: 'application/pdf',
            fileKind: 'PDF',
            sizeBytes: 100n,
            sha256: randomUUID(),
            scanStatus: options.infected ? 'INFECTED' : 'CLEAN',
          },
        },
        ...(status === 'PENDING' && { reviews: { create: {} } }),
      },
    });
  }

  async function newSolution(
    resourceId: string,
    status: SolutionStatus = 'APPROVED',
    options: { infected?: boolean; authorId?: string } = {},
  ) {
    return prisma.solution.create({
      data: {
        resourceId,
        authorId: options.authorId ?? author.id,
        contentMd: 'x',
        status,
        ...(status === 'PENDING' && { reviews: { create: {} } }),
        ...(options.infected && {
          images: {
            create: {
              r2Key: `solutions/${randomUUID()}/a.png`,
              mimeType: 'image/png',
              sizeBytes: 100n,
              sha256: randomUUID(),
              position: 0,
              scanStatus: 'INFECTED' as const,
            },
          },
        }),
      },
    });
  }

  const listOf = async (account: Account) =>
    dataOf<Item[]>(await send('get', '/me/notifications', account).expect(200));
  const unreadOf = async (account: Account) =>
    dataOf<{ count: number }>(
      await send('get', '/me/notifications/unread-count', account).expect(200),
    ).count;
  const typesOf = async (account: Account) =>
    (await listOf(account)).map((item) => item.type);
  const readAll = (account: Account, before: string) =>
    send('post', '/me/notifications/read-all', account, { before });
  /** Null parent: a first-level comment. */
  const comment = (
    account: Account,
    resourceId: string,
    place: { solutionId?: string; parentId?: string } = {},
  ) =>
    send('post', `/resources/${resourceId}/comments`, account, {
      body: 'Câu 2 sai',
      ...place,
    });
  const decide = (
    kind: 'resources' | 'solutions',
    id: string,
    action: 'approve' | 'reject' | 'remove',
    body: object,
  ) => send('post', `/mod/${kind}/${id}/${action}`, moderator, body);
  const reason = 'Ảnh mờ';

  // Sockets

  function connect(auth: object, options: object = {}) {
    const socket = io(url, {
      path: SOCKET_PATH,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth,
      ...options,
    });
    sockets.push(socket);
    return socket;
  }
  const eventOf = (socket: Socket, event: string) =>
    new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no ${event} within 5 s`)),
        5000,
      );
      socket.once(event, (value: unknown) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
  async function connected(account: Account) {
    const socket = connect({ token: account.token });
    await eventOf(socket, 'connect');
    return socket;
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(new FakeStorage())
      .overrideProvider(ClamavService)
      .useValue(new FakeScanner())
      .overrideProvider(JobsService)
      .useValue(jobs)
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;

    const faculty = await prisma.faculty.create({
      data: { code: `NT-${key}`, name: 'Khoa thử', slug: `nt-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: { facultyId, code: key, name: 'Môn', slug: key, kind: 'BOTH' },
    });
    subjectId = subject.id;
    [uploader, author, reader, moderator] = await Promise.all([
      newAccount(),
      newAccount(),
      newAccount(),
      newAccount('MODERATOR'),
    ]);
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    // Notifications go with their resource.
    await prisma.resource.deleteMany({ where: { subjectId } });
  });

  afterAll(async () => {
    await app.close();
    await prisma.subject.deleteMany({ where: { facultyId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('decisions on a resource', () => {
    it('tells the uploader about an approval, then a removal', async () => {
      const { id, updatedAt } = await newResource('PENDING');
      await decide('resources', id, 'approve', { updatedAt }).expect(200);
      expect(await listOf(uploader)).toEqual([
        {
          id: expect.any(String) as unknown,
          type: 'RESOURCE_APPROVED',
          count: 1,
          reason: null,
          resource: { id, title: 'Đề cuối kỳ' },
          solutionId: null,
          commentId: null,
          isRead: false,
          createdAt: expect.any(String) as unknown,
        },
      ]);
      await decide('resources', id, 'remove', { reason }).expect(200);
      expect(await listOf(uploader)).toMatchObject([
        { type: 'RESOURCE_REMOVED', reason },
        { type: 'RESOURCE_APPROVED' },
      ]);
      expect(await listOf(moderator)).toEqual([]);
    });

    it('passes on the reason of a rejection, by a moderator or the scan', async () => {
      const byHand = await newResource('PENDING');
      await decide('resources', byHand.id, 'reject', { reason }).expect(200);
      expect(await listOf(uploader)).toMatchObject([
        { type: 'RESOURCE_REJECTED', reason, resource: { id: byHand.id } },
      ]);
      const infected = await newResource('PENDING', { infected: true });
      await jobs.run('process-resource', { resourceId: infected.id });
      // A job may run twice.
      await jobs.run('process-resource', { resourceId: infected.id });
      const all = await listOf(uploader);
      expect(all).toHaveLength(2);
      expect(all[0]).toMatchObject({
        type: 'RESOURCE_REJECTED',
        resource: { id: infected.id },
        reason: expect.stringContaining('mã độc') as unknown,
      });
    });

    it('tells nobody when the decision fails or loses the race', async () => {
      const { id, updatedAt } = await newResource('PENDING');
      const old = new Date(updatedAt.getTime() - 1000);
      await expectError(
        decide('resources', id, 'approve', { updatedAt: old }),
        409,
        'INVALID_STATE',
      );
      // No open review: the change of the resource rolls back, the notification with it.
      await prisma.moderationReview.deleteMany({ where: { resourceId: id } });
      await expectError(
        decide('resources', id, 'reject', { reason }),
        409,
        'INVALID_STATE',
      );
      expect(await listOf(uploader)).toEqual([]);

      const raced = await newResource('PENDING');
      const both = await Promise.all(
        [1, 2].map(() => decide('resources', raced.id, 'reject', { reason })),
      );
      expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(await typesOf(uploader)).toEqual(['RESOURCE_REJECTED']);
    });

    it('tells about a removal after a report, but not about ones own', async () => {
      const mine = await newResource('APPROVED', { uploaderId: moderator.id });
      await decide('resources', mine.id, 'remove', { reason }).expect(200);
      expect(await listOf(moderator)).toEqual([]);

      const { id } = await newResource();
      const report = await prisma.report.create({
        data: { reason: 'SPAM', reporterId: reader.id, resourceId: id },
      });
      await send('post', `/mod/reports/${report.id}/resolve`, moderator, {
        action: 'REMOVE_TARGET',
        reason,
      }).expect(200);
      expect(await listOf(uploader)).toMatchObject([
        { type: 'RESOURCE_REMOVED', reason },
      ]);
    });
  });

  describe('decisions on a solution', () => {
    it('tells the author, and the uploader once', async () => {
      const resource = await newResource();
      const { id, updatedAt } = await newSolution(resource.id, 'PENDING');
      await decide('solutions', id, 'approve', { updatedAt }).expect(200);
      expect(await listOf(author)).toMatchObject([
        { type: 'SOLUTION_APPROVED', solutionId: id },
      ]);
      expect(await listOf(uploader)).toMatchObject([
        { type: 'NEW_SOLUTION', solutionId: id, resource: { id: resource.id } },
      ]);

      await send('patch', `/solutions/${id}`, author, {
        contentMd: 'sửa',
      }).expect(200);
      // Waiting again, so nobody but its author may know of it.
      expect(await listOf(uploader)).toEqual([]);
      expect(await unreadOf(uploader)).toBe(0);
      const edited = await prisma.solution.findUniqueOrThrow({ where: { id } });
      await decide('solutions', id, 'approve', {
        updatedAt: edited.updatedAt,
      }).expect(200);
      expect(await typesOf(author)).toEqual([
        'SOLUTION_APPROVED',
        'SOLUTION_APPROVED',
      ]);
      expect(await typesOf(uploader)).toEqual(['NEW_SOLUTION']);

      await decide('solutions', id, 'remove', { reason }).expect(200);
      expect((await listOf(author))[0]).toMatchObject({
        type: 'SOLUTION_REMOVED',
        reason,
      });
    });

    it('passes on the reason of a rejection, by a moderator or the scan', async () => {
      const resource = await newResource();
      const byHand = await newSolution(resource.id, 'PENDING');
      await decide('solutions', byHand.id, 'reject', { reason }).expect(200);
      const infected = await newSolution(resource.id, 'PENDING', {
        infected: true,
      });
      await jobs.run('process-solution', { solutionId: infected.id });
      expect(await listOf(author)).toMatchObject([
        {
          type: 'SOLUTION_REJECTED',
          solutionId: infected.id,
          reason: expect.stringContaining('mã độc') as unknown,
        },
        { type: 'SOLUTION_REJECTED', solutionId: byHand.id, reason },
      ]);
      expect(await listOf(uploader)).toEqual([]);
    });

    it('does not tell uploaders about their own solution', async () => {
      const resource = await newResource();
      const { id, updatedAt } = await newSolution(resource.id, 'PENDING', {
        authorId: uploader.id,
      });
      await decide('solutions', id, 'approve', { updatedAt }).expect(200);
      expect(await typesOf(uploader)).toEqual(['SOLUTION_APPROVED']);
    });
  });

  describe('comments', () => {
    it('groups comments that arrive together', async () => {
      const { id } = await newResource();
      const all = await Promise.all(
        [reader, author, reader, author, moderator].map((account) =>
          comment(account, id),
        ),
      );
      expect(all.map((res) => res.status)).toEqual([201, 201, 201, 201, 201]);
      const [item, ...rest] = await listOf(uploader);
      expect(rest).toEqual([]);
      expect(item).toMatchObject({ type: 'NEW_COMMENT', count: 5 });
      expect(all.map((res) => dataOf<Item>(res).id)).toContain(item.commentId);
      expect(await unreadOf(uploader)).toBe(1);
    });

    it('starts a new one after reading, and keeps places apart', async () => {
      const { id } = await newResource();
      const solution = await newSolution(id);
      await comment(reader, id).expect(201);
      const [first] = await listOf(uploader);
      expect(
        dataOf(await readAll(uploader, first.createdAt).expect(200)),
      ).toEqual({ count: 0 });
      await comment(reader, id).expect(201);
      expect(await listOf(uploader)).toMatchObject([
        { count: 1, isRead: false },
        { count: 1, isRead: true },
      ]);
      // On a solution: its author, not the uploader.
      await comment(reader, id, { solutionId: solution.id }).expect(201);
      expect(await listOf(author)).toMatchObject([
        { type: 'NEW_COMMENT', solutionId: solution.id },
      ]);
      expect(await unreadOf(uploader)).toBe(1);
    });

    it('tells only the first commenter about replies, never oneself', async () => {
      const { id } = await newResource();
      await comment(uploader, id).expect(201);
      expect(await listOf(uploader)).toEqual([]);
      const parent = dataOf<Item>(await comment(reader, id).expect(201));
      const place = { parentId: parent.id };
      await comment(reader, id, place).expect(201);
      await comment(author, id, place).expect(201);
      await comment(moderator, id, place).expect(201);
      expect(await listOf(reader)).toMatchObject([
        { type: 'NEW_REPLY', count: 2 },
      ]);
      expect(await listOf(uploader)).toMatchObject([
        { type: 'NEW_COMMENT', count: 1 },
      ]);
    });

    it('works when the owner deleted their account', async () => {
      const { id } = await newResource();
      await prisma.resource.update({
        where: { id },
        data: { uploaderId: null },
      });
      await comment(reader, id).expect(201);
      expect(
        await prisma.notification.count({ where: { resourceId: id } }),
      ).toBe(0);
    });

    it('hides comments on a removed resource, but not the removal', async () => {
      const { id } = await newResource();
      await comment(reader, id).expect(201);
      await decide('resources', id, 'remove', { reason }).expect(200);
      expect(await typesOf(uploader)).toEqual(['RESOURCE_REMOVED']);
      expect(await unreadOf(uploader)).toBe(1);
    });
  });

  describe('reading', () => {
    it('leaves one that arrived after the list was loaded', async () => {
      const first = await newResource();
      const second = await newResource();
      await comment(reader, first.id).expect(201);
      const [shown] = await listOf(uploader);
      await comment(reader, second.id).expect(201);
      expect(
        dataOf(await readAll(uploader, shown.createdAt).expect(200)),
      ).toEqual({ count: 1 });
      expect(await listOf(uploader)).toMatchObject([
        { resource: { id: second.id }, isRead: false },
        { resource: { id: first.id }, isRead: true },
      ]);
    });

    it('is private, paginated and validated', async () => {
      for (let i = 0; i < 3; i++) {
        await comment(reader, (await newResource()).id).expect(201);
      }
      const page = await send(
        'get',
        '/me/notifications?page=2&pageSize=2',
        uploader,
      ).expect(200);
      expect(page.body).toMatchObject({
        data: [{ type: 'NEW_COMMENT' }],
        meta: { page: 2, total: 3, totalPages: 2 },
      });
      const later = new Date(Date.now() + 60_000).toISOString();
      await readAll(reader, later).expect(200);
      expect(await listOf(reader)).toEqual([]);
      expect(await unreadOf(uploader)).toBe(3);

      for (const pending of [
        send('get', '/me/notifications'),
        send('get', '/me/notifications/unread-count'),
        send('post', '/me/notifications/read-all', undefined, {
          before: later,
        }),
      ]) {
        await expectError(pending, 401, 'UNAUTHENTICATED');
      }
      for (const body of [{}, { before: 'hôm nay' }, { before: later, x: 1 }]) {
        await expectError(
          send('post', '/me/notifications/read-all', uploader, body),
          400,
          'VALIDATION_FAILED',
        );
      }
      await expectError(
        send('get', '/me/notifications?pageSize=51', uploader),
        400,
        'VALIDATION_FAILED',
      );
    });

    it('deletes those whose latest event is over 90 days old', async () => {
      const { id } = await newResource();
      const day = 24 * 60 * 60 * 1000;
      const row = (age: number) => ({
        userId: uploader.id,
        type: 'RESOURCE_APPROVED' as const,
        resourceId: id,
        occurredAt: new Date(Date.now() - age * day),
      });
      await prisma.notification.createMany({ data: [row(91), row(89)] });
      await jobs.run('clean-notifications');
      expect(await listOf(uploader)).toHaveLength(1);
    });
  });

  describe('WebSocket', () => {
    it('signals every tab of the recipient after the commit, and nobody else', async () => {
      const { id } = await newResource();
      const [tab, otherTab, stranger] = await Promise.all([
        connected(uploader),
        connected(uploader),
        connected(reader),
      ]);
      const strangerHeard = jest.fn();
      stranger.onAny(strangerHeard);
      // What the client does on a signal: ask the API. The data must be there already.
      const counted = eventOf(tab, CHANGED).then(() => unreadOf(uploader));
      const heard = eventOf(otherTab, CHANGED);
      await comment(reader, id).expect(201);
      expect(await counted).toBe(1);
      // Without content.
      expect(await heard).toBeUndefined();

      const read = eventOf(otherTab, CHANGED);
      const [shown] = await listOf(uploader);
      await readAll(uploader, shown.createdAt).expect(200);
      await read;
      expect(strangerHeard).not.toHaveBeenCalled();
    });

    it('sends nothing when the decision rolls back', async () => {
      const { id } = await newResource('PENDING');
      await prisma.moderationReview.deleteMany({ where: { resourceId: id } });
      const heard = jest.fn();
      const tab = await connected(uploader);
      tab.on(CHANGED, heard);
      await decide('resources', id, 'reject', { reason }).expect(409);
      // A later signal proves that an earlier one would have arrived.
      const next = eventOf(tab, CHANGED);
      await comment(reader, (await newResource()).id).expect(201);
      await next;
      expect(heard).toHaveBeenCalledTimes(1);
    });

    it('refuses a missing, wrong, expired or foreign token and a banned user', async () => {
      const jwt = new JwtService();
      const sign = (secret: string, expiresIn: number, sub = reader.id) =>
        jwt.sign({ sub, role: 'USER' }, { secret, expiresIn });
      const secret = process.env.JWT_ACCESS_SECRET ?? '';
      const banned = await newAccount();
      await prisma.user.update({
        where: { id: banned.id },
        data: { status: 'BANNED' },
      });
      const cases: [object, string][] = [
        [{}, 'UNAUTHENTICATED'],
        [{ token: 'abc' }, 'UNAUTHENTICATED'],
        [{ token: { a: 1 } }, 'UNAUTHENTICATED'],
        [{ token: sign(secret, -1) }, 'UNAUTHENTICATED'],
        [{ token: sign('x'.repeat(40), 60) }, 'UNAUTHENTICATED'],
        [{ token: sign(secret, 60, randomUUID()) }, 'UNAUTHENTICATED'],
        [{ token: banned.token }, 'ACCOUNT_BANNED'],
      ];
      for (const [auth, code] of cases) {
        const error = await eventOf(connect(auth), 'connect_error');
        expect(error).toMatchObject({ data: { code } });
      }
      // The token belongs in `auth`: an address ends up in logs.
      const inQuery = connect({}, { query: { token: reader.token } });
      expect(await eventOf(inQuery, 'connect_error')).toMatchObject({
        data: { code: 'UNAUTHENTICATED' },
      });
    });

    it('ends the connection when the access token ends', async () => {
      const token = new JwtService().sign(
        { sub: reader.id, role: 'USER' },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 2 },
      );
      const socket = connect({ token });
      await eventOf(socket, 'connect');
      await eventOf(socket, 'disconnect');
      expect(socket.connected).toBe(false);
    });

    it('limits the connections of one user', async () => {
      await Promise.all(
        Array.from({ length: MAX_SOCKETS_PER_USER }, () => connected(author)),
      );
      const extra = connect({ token: author.token });
      await eventOf(extra, 'disconnect');
      await connected(reader);
    });

    it('checks one sign-in at a time per connection', async () => {
      const findAuthState = jest.spyOn(app.get(UsersService), 'findAuthState');
      const address = `${url.replace('http', 'ws')}${SOCKET_PATH}/`;
      const raw = new WebSocket(`${address}?EIO=4&transport=websocket`);
      const closed = new Promise((resolve) => {
        raw.addEventListener('close', resolve);
      });
      await new Promise((resolve) => raw.addEventListener('open', resolve));
      // "40": the CONNECT packet of Socket.IO.
      const packet = `40${JSON.stringify({ token: reader.token })}`;
      for (let i = 0; i < 200; i++) raw.send(packet);
      await closed;
      expect(findAuthState.mock.calls.length).toBeLessThan(5);
      findAuthState.mockRestore();
    });

    it('has no long polling', async () => {
      const res = await request(url).get(
        `${SOCKET_PATH}/?EIO=4&transport=polling`,
      );
      expect(res.status).toBe(400);
    });
  });
});
