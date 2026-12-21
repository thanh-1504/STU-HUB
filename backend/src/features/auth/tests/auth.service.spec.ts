import type { MailService } from '../../../core/mail/mail.service';
import type { Tx } from '../../../core/prisma/prisma.types';
import type { TransactionService } from '../../../core/prisma/transaction.service';
import { AppException } from '../../../shared/errors/app.exception';
import { ErrorCode } from '../../../shared/errors/error-code';
import type { CatalogService } from '../../catalog/catalog.service';
import type { UsersService } from '../../users/users.service';
import { AuthService } from '../auth.service';
import type { HashingService } from '../hashing.service';
import { LoginAttemptsService } from '../login-attempts.service';
import type { OtpService } from '../otp.service';
import type { TokenService } from '../token.service';
import { expectAppError } from './test-helpers';

const client = { ip: '1.2.3.4', userAgent: 'jest' };
const tx = {} as Tx;
const VERIFIED = new Date('2026-12-01T00:00:00.000Z');

type Credentials = {
  id: string;
  role: 'USER';
  status: 'ACTIVE' | 'BANNED';
  emailVerifiedAt: Date | null;
  passwordHash: string;
};

const limiters: LoginAttemptsService[] = [];
afterEach(() => limiters.splice(0).forEach((l) => l.onModuleDestroy()));

function setup(user: Partial<Credentials> | null) {
  const stored: Credentials | null = user && {
    id: 'user-1',
    role: 'USER',
    status: 'ACTIVE',
    emailVerifiedAt: VERIFIED,
    passwordHash: '$2b$hash',
    ...user,
  };
  const users = {
    findCredentialsByEmail: jest.fn().mockResolvedValue(stored),
    createUnverified: jest.fn().mockResolvedValue({ id: 'user-1' }),
    replaceUnverified: jest.fn().mockResolvedValue(true),
    markVerified: jest.fn().mockResolvedValue(true),
    setPasswordHash: jest.fn(),
    getProfile: jest.fn().mockResolvedValue({ id: 'user-1', role: 'USER' }),
  };
  const catalog = {
    findSelectableFaculty: jest.fn().mockResolvedValue({ id: 'f-1' }),
  };
  const otp = {
    lockEmail: jest.fn(),
    issue: jest.fn().mockResolvedValue('123456'),
    hasActive: jest.fn().mockResolvedValue(false),
    check: jest.fn().mockResolvedValue('otp-1'),
    consume: jest.fn(),
  };
  const tokens = {
    issueRefreshToken: jest.fn().mockResolvedValue('refresh'),
    signAccessToken: jest.fn().mockReturnValue('access'),
    revokeAllOfUser: jest.fn(),
  };
  const hashing = {
    hashPassword: jest.fn().mockResolvedValue('$2b$new'),
    verifyPassword: jest.fn().mockResolvedValue(true),
    burnTime: jest.fn().mockResolvedValue(undefined),
  };
  const mail = { send: jest.fn().mockResolvedValue(undefined) };
  const loginAttempts = new LoginAttemptsService();
  const transactions = {
    run: jest.fn((work: (t: Tx) => Promise<unknown>) => work(tx)),
  };
  const service = new AuthService(
    users as unknown as UsersService,
    catalog as unknown as CatalogService,
    otp as unknown as OtpService,
    tokens as unknown as TokenService,
    hashing as unknown as HashingService,
    loginAttempts,
    mail as unknown as MailService,
    transactions as unknown as TransactionService,
  );
  limiters.push(loginAttempts);
  return { users, catalog, otp, tokens, hashing, mail, loginAttempts, service };
}

const registerDto = {
  displayName: 'An',
  email: 'an@example.com',
  facultyId: 'f-1',
  password: 'matkhau1!',
};

describe('AuthService.register', () => {
  it('creates an unverified account and mails a code after the transaction', async () => {
    const { users, otp, mail, service } = setup(null);

    await expect(service.register(registerDto, client)).resolves.toEqual({
      email: 'an@example.com',
      alreadySent: false,
    });
    expect(users.createUnverified).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        email: 'an@example.com',
        passwordHash: '$2b$new',
      }),
    );
    expect(otp.issue).toHaveBeenCalledWith(
      tx,
      'an@example.com',
      'VERIFY_EMAIL',
      '1.2.3.4',
    );
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'an@example.com' }),
    );
  });

  it('changes nothing while the pending sign-up still has a valid code', async () => {
    const { users, otp, mail, service } = setup({ emailVerifiedAt: null });
    otp.hasActive.mockResolvedValue(true);
    await expect(service.register(registerDto, client)).resolves.toEqual({
      email: 'an@example.com',
      alreadySent: true,
    });
    expect(users.createUnverified).not.toHaveBeenCalled();
    expect(users.replaceUnverified).not.toHaveBeenCalled();
    expect(otp.issue).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('replaces a pending sign-up whose code has expired, and sends a new code', async () => {
    const { users, otp, mail, service } = setup({ emailVerifiedAt: null });
    await expect(service.register(registerDto, client)).resolves.toEqual({
      email: 'an@example.com',
      alreadySent: false,
    });
    expect(users.replaceUnverified).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ passwordHash: '$2b$new' }),
    );
    expect(otp.issue).toHaveBeenCalled();
    expect(mail.send).toHaveBeenCalled();
  });

  it('refuses when the account was verified before the replace ran', async () => {
    const { users, service } = setup({ emailVerifiedAt: null });
    users.replaceUnverified.mockResolvedValue(false);
    await expectAppError(
      service.register(registerDto, client),
      ErrorCode.EMAIL_TAKEN,
    );
  });

  it('refuses the email of a verified account', async () => {
    const { users, mail, service } = setup({});
    await expectAppError(
      service.register(registerDto, client),
      ErrorCode.EMAIL_TAKEN,
    );
    expect(users.createUnverified).not.toHaveBeenCalled();
    expect(users.replaceUnverified).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('refuses a disposable email', async () => {
    const { service } = setup(null);
    await expectAppError(
      service.register({ ...registerDto, email: 'x@mailinator.com' }, client),
      ErrorCode.DISPOSABLE_EMAIL,
    );
  });

  it('refuses a faculty a student cannot pick', async () => {
    const { catalog, service } = setup(null);
    catalog.findSelectableFaculty.mockResolvedValue(null);
    await expectAppError(
      service.register(registerDto, client),
      ErrorCode.VALIDATION_FAILED,
    );
  });

  it('still succeeds when the mail provider fails', async () => {
    const { mail, service } = setup(null);
    mail.send.mockRejectedValue(new Error('provider down'));
    await expect(service.register(registerDto, client)).resolves.toBeDefined();
  });
});

describe('AuthService.login', () => {
  const dto = { email: 'an@example.com', password: 'matkhau1!' };

  it('signs in a verified account with the right password', async () => {
    const { service } = setup({});
    await expect(service.login(dto, client)).resolves.toMatchObject({
      accessToken: 'access',
      refreshToken: 'refresh',
    });
  });

  it('gives the same error for an unknown email and a wrong password', async () => {
    const unknown = setup(null);
    await expectAppError(
      unknown.service.login(dto, client),
      ErrorCode.INVALID_CREDENTIALS,
    );
    expect(unknown.hashing.burnTime).toHaveBeenCalled();

    const wrong = setup({});
    wrong.hashing.verifyPassword.mockResolvedValue(false);
    await expectAppError(
      wrong.service.login(dto, client),
      ErrorCode.INVALID_CREDENTIALS,
    );
  });

  it('never sends a code after a wrong password', async () => {
    const { hashing, otp, service } = setup({ emailVerifiedAt: null });
    hashing.verifyPassword.mockResolvedValue(false);
    await expectAppError(
      service.login(dto, client),
      ErrorCode.INVALID_CREDENTIALS,
    );
    expect(otp.issue).not.toHaveBeenCalled();
  });

  it('sends a new code when the password is right but the email is not verified', async () => {
    const { otp, tokens, service } = setup({ emailVerifiedAt: null });
    const error = await expectAppError(
      service.login(dto, client),
      ErrorCode.EMAIL_NOT_VERIFIED,
    );
    expect(error.details).toEqual({ codeSent: true });
    expect(otp.issue).toHaveBeenCalledWith(
      tx,
      'an@example.com',
      'VERIFY_EMAIL',
      '1.2.3.4',
    );
    expect(tokens.issueRefreshToken).not.toHaveBeenCalled();
  });

  it('says when no code was sent because one went out moments ago', async () => {
    const { otp, service } = setup({ emailVerifiedAt: null });
    otp.issue.mockRejectedValue(
      new AppException(ErrorCode.RATE_LIMITED, { retryAfterSec: 30 }),
    );
    const error = await expectAppError(
      service.login(dto, client),
      ErrorCode.EMAIL_NOT_VERIFIED,
    );
    expect(error.details).toEqual({ codeSent: false, resendAfterSec: 30 });
  });

  it('refuses a banned account with the right password', async () => {
    const { service } = setup({ status: 'BANNED' });
    await expectAppError(service.login(dto, client), ErrorCode.ACCOUNT_BANNED);
  });

  it('blocks the email after 10 wrong passwords', async () => {
    const { hashing, loginAttempts, service } = setup({});
    for (let i = 0; i < 10; i++) loginAttempts.reserve(dto.email);
    await expectAppError(service.login(dto, client), ErrorCode.RATE_LIMITED);
    expect(hashing.verifyPassword).not.toHaveBeenCalled();
  });

  it('counts requests still waiting for bcrypt, so parallel guesses stop at 10', async () => {
    const { hashing, service } = setup({});
    hashing.verifyPassword.mockResolvedValue(false);
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, () => service.login(dto, client)),
    );
    expect(hashing.verifyPassword).toHaveBeenCalledTimes(10);
    const codes = results.map((r) =>
      r.status === 'rejected' ? (r.reason as AppException).code : null,
    );
    expect(codes.filter((c) => c === ErrorCode.RATE_LIMITED)).toHaveLength(5);
  });
});

describe('AuthService.forgotPassword', () => {
  const dto = { email: 'an@example.com' };

  it('sends a reset code to a verified account', async () => {
    const { otp, service } = setup({});
    await service.forgotPassword(dto, client);
    expect(otp.issue).toHaveBeenCalledWith(
      tx,
      'an@example.com',
      'RESET_PASSWORD',
      '1.2.3.4',
    );
  });

  it('tells an unverified account so, and sends nothing', async () => {
    const { otp, service } = setup({ emailVerifiedAt: null });
    await expectAppError(
      service.forgotPassword(dto, client),
      ErrorCode.EMAIL_NOT_VERIFIED,
    );
    expect(otp.issue).not.toHaveBeenCalled();
  });

  it('answers an unknown email like a known one, and sends nothing', async () => {
    const known = setup({});
    const unknown = setup(null);
    await expect(unknown.service.forgotPassword(dto, client)).resolves.toEqual(
      await known.service.forgotPassword(dto, client),
    );
    expect(unknown.otp.issue).not.toHaveBeenCalled();
  });
});

describe('AuthService.verifyEmail', () => {
  const dto = { email: 'an@example.com', code: '123456' };

  it('locks the email, uses the code and signs in', async () => {
    const { otp, users, service } = setup({ emailVerifiedAt: null });
    await expect(service.verifyEmail(dto, client)).resolves.toMatchObject({
      accessToken: 'access',
    });
    expect(otp.lockEmail).toHaveBeenCalledWith(tx, 'an@example.com');
    expect(otp.consume).toHaveBeenCalledWith(tx, 'otp-1');
    expect(users.markVerified).toHaveBeenCalled();
  });

  it('fails, and so rolls back, when the account was verified meanwhile', async () => {
    const { users, tokens, service } = setup({ emailVerifiedAt: null });
    users.markVerified.mockResolvedValue(false);
    await expectAppError(
      service.verifyEmail(dto, client),
      ErrorCode.OTP_INVALID,
    );
    expect(tokens.issueRefreshToken).not.toHaveBeenCalled();
  });
});

describe('AuthService.resetPassword', () => {
  it('returns the documented message', async () => {
    const { service } = setup({});
    await expect(
      service.resetPassword({
        email: 'an@example.com',
        code: '123456',
        password: 'matkhau2!',
      }),
    ).resolves.toEqual({ message: 'Đặt lại mật khẩu thành công.' });
  });
});
