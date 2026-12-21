import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { MailService } from '../src/core/mail/mail.service';
import { BCRYPT_COST } from '../src/features/auth/auth.constants';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { PrismaClient } from '../src/generated/prisma/client';
import { Roles } from '../src/shared/decorators/roles.decorator';

// A role route, since no feature has one yet.
@Controller('admin/sample')
class SampleAdminController {
  @Roles('ADMIN')
  @Get()
  get() {
    return { ok: true };
  }
}

@Module({ imports: [AppModule], controllers: [SampleAdminController] })
class TestAppModule {}

const PASSWORD = 'matkhau1!';

/**
 * The whole account flow over HTTP against a real database. Every test uses fresh
 * emails, and afterAll deletes exactly the rows these tests created.
 */
describe('Auth (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const emails: string[] = [];
  const mails: { to: string; subject: string; text: string }[] = [];
  let facultyId: string;
  let generalFacultyId: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();
    jest.spyOn(app.get(MailService), 'send').mockImplementation((message) => {
      mails.push(message);
      return Promise.resolve();
    });

    const key = randomUUID();
    const [faculty, general] = await Promise.all([
      prisma.faculty.create({
        data: { code: `F-${key}`, name: 'Test', slug: `f-${key}` },
      }),
      prisma.faculty.create({
        data: {
          code: `G-${key}`,
          name: 'Chung',
          slug: `g-${key}`,
          isGeneral: true,
        },
      }),
    ]);
    facultyId = faculty.id;
    generalFacultyId = general.id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.otpCode.deleteMany({ where: { email: { in: emails } } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } }); // tokens cascade
    await prisma.faculty.deleteMany({
      where: { id: { in: [facultyId, generalFacultyId] } },
    });
    await prisma.$disconnect();
  });

  const http = () => request(app.getHttpServer());
  const post = (path: string, body?: object) =>
    http().post(`/api/v1${path}`).send(body);

  function newEmail() {
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    return email;
  }

  function lastCode(email: string) {
    const mail = mails.filter((m) => m.to === email).at(-1);
    const code = mail?.text.match(/\d{6}/)?.[0];
    if (!code) throw new Error('no code was mailed');
    return code;
  }

  /** Moves the codes of this email back in time, past the 60-second resend wait. */
  async function ageCodes(email: string) {
    await prisma.$executeRaw`
      UPDATE otp_codes SET created_at = created_at - interval '2 minutes' WHERE email = ${email}`;
  }

  /** Ends every code of this email now, as if 10 minutes had passed. */
  async function expireCodes(email: string) {
    await prisma.$executeRaw`
      UPDATE otp_codes SET expires_at = now() - interval '1 second',
        created_at = created_at - interval '2 minutes'
      WHERE email = ${email}`;
  }

  function refreshCookie(res: request.Response) {
    const header = res.headers['set-cookie'] as unknown as string[] | undefined;
    const cookie = header?.find((c) => c.startsWith('stu_rt='));
    if (!cookie) throw new Error('no refresh cookie');
    return cookie;
  }
  const cookieValue = (cookie: string) => cookie.split(';')[0];

  function register(email: string, password = PASSWORD, displayName = 'An') {
    return post('/auth/register', { displayName, email, facultyId, password });
  }

  async function signedUp(email = newEmail()) {
    await register(email).expect(201);
    const res = await post('/auth/verify-email', {
      email,
      code: lastCode(email),
    }).expect(200);
    return {
      email,
      accessToken: (res.body as { data: { accessToken: string } }).data
        .accessToken,
      cookie: cookieValue(refreshCookie(res)),
    };
  }

  describe('sign-up and email verification', () => {
    it('verifies with the mailed code, signs in and sets a safe refresh cookie', async () => {
      const email = newEmail();
      await register(` ${email.toUpperCase()} `).expect(201);

      const res = await post('/auth/verify-email', {
        email,
        code: lastCode(email),
      }).expect(200);

      expect(res.body).toMatchObject({
        success: true,
        data: {
          user: {
            email,
            displayName: 'An',
            role: 'USER',
            faculty: { id: facultyId },
          },
        },
      });
      const cookie = refreshCookie(res);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      expect(res.text).not.toMatch(/passwordHash|codeHash|tokenHash/);
      expect(res.text).not.toContain(PASSWORD);
    });

    it('changes nothing while the pending sign-up still has a valid code', async () => {
      const email = newEmail();
      await register(email, PASSWORD, 'First').expect(201);
      const code = lastCode(email);
      await ageCodes(email);
      const before = mails.length;

      const again = await register(email, 'khac1234@', 'Second').expect(201);
      expect(again.body).toMatchObject({
        data: { email, alreadySent: true },
      });
      expect(mails.length).toBe(before);

      const res = await post('/auth/verify-email', { email, code }).expect(200);
      expect(res.body).toMatchObject({
        data: { user: { displayName: 'First' } },
      });
      await post('/auth/login', { email, password: 'khac1234@' }).expect(401);
      await post('/auth/login', { email, password: PASSWORD }).expect(200);
    });

    it('replaces a pending sign-up once its code has expired', async () => {
      const email = newEmail();
      await register(email, PASSWORD, 'First').expect(201);
      const firstCode = lastCode(email);
      await expireCodes(email);

      const again = await register(email, 'khac1234@', 'Second').expect(201);
      expect(again.body).toMatchObject({
        data: { email, alreadySent: false },
      });
      const secondCode = lastCode(email);
      if (firstCode !== secondCode) {
        await post('/auth/verify-email', { email, code: firstCode }).expect(
          401,
        );
      }
      const res = await post('/auth/verify-email', {
        email,
        code: secondCode,
      }).expect(200);
      expect(res.body).toMatchObject({
        data: { user: { displayName: 'Second' } },
      });
      await post('/auth/login', { email, password: PASSWORD }).expect(401);
      await post('/auth/login', { email, password: 'khac1234@' }).expect(200);
    });

    it('tests at most 5 codes when many arrive together', async () => {
      const email = newEmail();
      await register(email).expect(201);
      const code = lastCode(email);
      const wrong = Array.from({ length: 12 }, (_, i) =>
        String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'),
      );
      await Promise.all(
        wrong.map((c) => post('/auth/verify-email', { email, code: c })),
      );
      const row = await prisma.otpCode.findFirst({
        where: { email },
        orderBy: { createdAt: 'desc' },
        select: { attempts: true },
      });
      expect(row?.attempts).toBe(5);
      await post('/auth/verify-email', { email, code }).expect(401);
    });

    it('refuses the email of a verified account', async () => {
      const { email } = await signedUp();
      const res = await register(email).expect(409);
      expect(res.body).toMatchObject({ error: { code: 'EMAIL_TAKEN' } });
    });

    it('refuses the shared faculty and a weak password', async () => {
      await post('/auth/register', {
        displayName: 'An',
        email: newEmail(),
        facultyId: generalFacultyId,
        password: PASSWORD,
      }).expect(400);
      await register(newEmail(), 'matkhau12').expect(400);
    });

    it('locks the code after 5 wrong attempts', async () => {
      const email = newEmail();
      await register(email).expect(201);
      const code = lastCode(email);
      const wrong = code === '000000' ? '111111' : '000000';
      for (let left = 4; left >= 0; left--) {
        const res = await post('/auth/verify-email', {
          email,
          code: wrong,
        }).expect(401);
        expect(res.body).toMatchObject({
          error: { details: { attemptsLeft: left } },
        });
      }
      await post('/auth/verify-email', { email, code }).expect(401);
    });

    it('sends one code when two requests arrive together', async () => {
      const email = newEmail();
      await register(email).expect(201);
      await ageCodes(email);
      const before = mails.length;

      const results = await Promise.all([
        post('/auth/otp/resend', { email, purpose: 'VERIFY_EMAIL' }),
        post('/auth/otp/resend', { email, purpose: 'VERIFY_EMAIL' }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
      expect(mails.length - before).toBe(1);
    });
  });

  describe('sign-in', () => {
    it('sends a new code when the password is right but the email is unverified', async () => {
      const email = newEmail();
      await register(email).expect(201);
      await ageCodes(email);

      const res = await post('/auth/login', {
        email,
        password: PASSWORD,
      }).expect(403);
      expect(res.body).toMatchObject({
        error: { code: 'EMAIL_NOT_VERIFIED', details: { codeSent: true } },
      });
      await post('/auth/verify-email', { email, code: lastCode(email) }).expect(
        200,
      );
    });

    it('gives one answer for an unknown email and a wrong password', async () => {
      const { email } = await signedUp();
      const wrong = await post('/auth/login', {
        email,
        password: 'sai12345!',
      }).expect(401);
      const unknown = await post('/auth/login', {
        email: newEmail(),
        password: PASSWORD,
      }).expect(401);
      expect(wrong.body).toEqual(unknown.body);
    });

    it('signs in the seeded admin, who has no faculty', async () => {
      const email = newEmail();
      await prisma.user.create({
        data: {
          email,
          displayName: 'Admin',
          role: 'ADMIN',
          emailVerifiedAt: new Date(),
          passwordHash: await hash('any admin password', BCRYPT_COST),
        },
      });
      const res = await post('/auth/login', {
        email,
        password: 'any admin password',
      }).expect(200);
      expect(res.body).toMatchObject({
        data: { user: { role: 'ADMIN', faculty: null } },
      });
    });

    it('refuses an account left without a password by the migration', async () => {
      const email = newEmail();
      await prisma.user.create({
        data: {
          email,
          displayName: 'Old',
          emailVerifiedAt: new Date(),
          passwordHash: '!no-password',
        },
      });
      await post('/auth/login', { email, password: '!no-password' }).expect(
        401,
      );
    });
  });

  describe('forgotten password', () => {
    it('tells an unverified account so and sends nothing', async () => {
      const email = newEmail();
      await register(email).expect(201);
      const before = mails.length;
      const res = await post('/auth/password/forgot', { email }).expect(403);
      expect(res.body).toMatchObject({ error: { code: 'EMAIL_NOT_VERIFIED' } });
      expect(mails.length).toBe(before);
    });

    it('answers an unknown email like a known one', async () => {
      const res = await post('/auth/password/forgot', {
        email: newEmail(),
      }).expect(200);
      expect(res.body).toMatchObject({ success: true });
      expect(
        typeof (res.body as { data: { message: unknown } }).data.message,
      ).toBe('string');
    });

    it('resets the password with the code and signs out every device', async () => {
      const { email, cookie } = await signedUp();
      await ageCodes(email);
      await post('/auth/password/forgot', { email }).expect(200);
      const code = lastCode(email);

      // A reset code does not verify an email, and the reverse.
      await post('/auth/verify-email', { email, code }).expect(401);
      await post('/auth/password/reset', {
        email,
        code,
        password: 'moi12345#',
      })
        .expect(200)
        .expect((res) =>
          expect(res.body).toMatchObject({
            data: { message: 'Đặt lại mật khẩu thành công.' },
          }),
        );

      await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .expect(401);
      await post('/auth/login', { email, password: PASSWORD }).expect(401);
      await post('/auth/login', { email, password: 'moi12345#' }).expect(200);
      await post('/auth/password/reset', {
        email,
        code,
        password: 'lai12345#',
      }).expect(401);
    });
  });

  describe('sessions', () => {
    const refresh = (cookie: string) =>
      http().post('/api/v1/auth/refresh').set('Cookie', cookie);

    it('rotates the refresh token, allows a 10-second grace, then revokes the family', async () => {
      const { cookie: first } = await signedUp();

      const rotated = await refresh(first).expect(200);
      const second = cookieValue(refreshCookie(rotated));
      expect(second).not.toBe(first);

      // Within 10 seconds the replaced token still works (lost response, page reload).
      const graced = await refresh(first).expect(200);
      const third = cookieValue(refreshCookie(graced));

      // Later, the replaced token is treated as stolen: the whole session ends.
      await prisma.$executeRaw`
        UPDATE refresh_tokens SET revoked_at = revoked_at - interval '1 minute'
        WHERE revoked_at IS NOT NULL
          AND user_id IN (SELECT id FROM users WHERE email = ANY(${emails}))`;
      const reused = await refresh(first).expect(401);
      expect(reused.body).toMatchObject({
        error: { code: 'REFRESH_TOKEN_INVALID' },
      });
      await refresh(third).expect(401);
    });

    it('logout ends the session and is idempotent', async () => {
      const { cookie } = await signedUp();
      const res = await http()
        .post('/api/v1/auth/logout')
        .set('Cookie', cookie)
        .expect(200);
      expect(refreshCookie(res)).toMatch(/stu_rt=;/);
      await refresh(cookie).expect(401);
      await http().post('/api/v1/auth/logout').expect(200);
    });

    it('logout-all needs an access token and ends every session', async () => {
      const { email, accessToken, cookie } = await signedUp();
      const other = await post('/auth/login', {
        email,
        password: PASSWORD,
      }).expect(200);

      await http().post('/api/v1/auth/logout-all').expect(401);
      await http()
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      await refresh(cookie).expect(401);
      await refresh(cookieValue(refreshCookie(other))).expect(401);
    });
  });

  describe('guard', () => {
    it('reads and updates the profile with an access token', async () => {
      const { accessToken } = await signedUp();
      const auth = { Authorization: `Bearer ${accessToken}` };

      await http().get('/api/v1/me').expect(401);
      const res = await http()
        .patch('/api/v1/me')
        .set(auth)
        .send({ displayName: '  Bình  ' })
        .expect(200);
      expect(res.body).toMatchObject({ data: { displayName: 'Bình' } });
      expect(res.text).not.toMatch(/passwordHash/);
    });

    it('applies a ban at once to writes and refreshes; reads trust the token', async () => {
      const { email, accessToken, cookie } = await signedUp();
      await prisma.user.update({
        where: { email },
        data: { status: 'BANNED' },
      });
      const auth = { Authorization: `Bearer ${accessToken}` };

      await http().get('/api/v1/me').set(auth).expect(200);
      const write = await http()
        .patch('/api/v1/me')
        .set(auth)
        .send({ displayName: 'X' });
      expect(write.status).toBe(403);
      expect(write.body).toMatchObject({ error: { code: 'ACCOUNT_BANNED' } });
      await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .expect(403);
      await post('/auth/login', { email, password: PASSWORD }).expect(403);
    });

    it('refuses a role route to a user and allows it to an admin', async () => {
      const { email, accessToken } = await signedUp();
      await http()
        .get('/api/v1/admin/sample')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(403);

      // The guard reads the role from the database on /admin, so the old token now passes.
      await prisma.user.update({ where: { email }, data: { role: 'ADMIN' } });
      await http()
        .get('/api/v1/admin/sample')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });

    it('serves the faculty list to guests', async () => {
      const res = await http().get('/api/v1/faculties').expect(200);
      expect(res.body).toMatchObject({ success: true });
      expect(Array.isArray((res.body as { data: unknown }).data)).toBe(true);
    });
  });
});
