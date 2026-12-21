import type { Tx } from '../../../core/prisma/prisma.types';
import { ErrorCode } from '../../../shared/errors/error-code';
import { OtpRepository } from '../otp.repository';
import { OtpService } from '../otp.service';
import { expectAppError, hashing } from './test-helpers';

const tx = {} as Tx;
const NOW = new Date('2026-12-17T08:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;

function setup() {
  const repository = {
    findSentToEmailSince: jest.fn().mockResolvedValue([]),
    findOldestSentFromIpSince: jest
      .fn()
      .mockResolvedValue({ count: 0, oldest: undefined }),
    expireActive: jest.fn(),
    create: jest.fn(),
    findActive: jest.fn(),
    reserveAttempt: jest.fn(),
    consume: jest.fn(),
    lockEmail: jest.fn(),
  };
  const hasher = hashing();
  const service = new OtpService(
    repository as unknown as OtpRepository,
    hasher,
  );
  return { repository, hasher, service };
}

describe('OtpService.issue', () => {
  it('stores a hashed 6-digit code and ends older codes of the same purpose', async () => {
    const { repository, hasher, service } = setup();

    const code = await service.issue(
      tx,
      'an@example.com',
      'VERIFY_EMAIL',
      '1.2.3.4',
      NOW,
    );

    expect(code).toMatch(/^\d{6}$/);
    expect(repository.expireActive).toHaveBeenCalledWith(
      tx,
      'an@example.com',
      'VERIFY_EMAIL',
      NOW,
    );
    expect(repository.create).toHaveBeenCalledWith(tx, {
      email: 'an@example.com',
      purpose: 'VERIFY_EMAIL',
      codeHash: hasher.hashOtp(code),
      expiresAt: new Date(NOW.getTime() + 10 * MIN),
      ipAddress: '1.2.3.4',
    });
  });

  it('allows a code 60 seconds after the last one', async () => {
    const { repository, service } = setup();
    repository.findSentToEmailSince.mockResolvedValue([ago(60_000)]);
    await expect(
      service.issue(tx, 'a@b.vn', 'VERIFY_EMAIL', 'ip', NOW),
    ).resolves.toMatch(/^\d{6}$/);
  });

  it('refuses a code within 60 seconds of the last one', async () => {
    const { repository, service } = setup();
    repository.findSentToEmailSince.mockResolvedValue([ago(20_000)]);

    const error = await expectAppError(
      service.issue(tx, 'a@b.vn', 'RESET_PASSWORD', 'ip', NOW),
      ErrorCode.RATE_LIMITED,
    );
    expect(error.details).toEqual({ retryAfterSec: 40 });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('allows the 5th code in an hour and refuses the 6th', async () => {
    const { repository, service } = setup();
    const four = [ago(50 * MIN), ago(40 * MIN), ago(30 * MIN), ago(20 * MIN)];
    repository.findSentToEmailSince.mockResolvedValue(four);
    await expect(
      service.issue(tx, 'a@b.vn', 'VERIFY_EMAIL', 'ip', NOW),
    ).resolves.toBeDefined();

    repository.findSentToEmailSince.mockResolvedValue([...four, ago(10 * MIN)]);
    const error = await expectAppError(
      service.issue(tx, 'a@b.vn', 'VERIFY_EMAIL', 'ip', NOW),
      ErrorCode.RATE_LIMITED,
    );
    // The oldest of the five leaves the window in 10 minutes.
    expect(error.details).toEqual({ retryAfterSec: 600 });
  });

  it('refuses the 51st code from one IP in an hour', async () => {
    const { repository, service } = setup();
    repository.findOldestSentFromIpSince.mockResolvedValue({
      count: 49,
      oldest: ago(30 * MIN),
    });
    await expect(
      service.issue(tx, 'a@b.vn', 'VERIFY_EMAIL', 'ip', NOW),
    ).resolves.toBeDefined();

    repository.findOldestSentFromIpSince.mockResolvedValue({
      count: 50,
      oldest: ago(30 * MIN),
    });
    await expectAppError(
      service.issue(tx, 'a@b.vn', 'VERIFY_EMAIL', 'ip', NOW),
      ErrorCode.RATE_LIMITED,
    );
  });
});

describe('OtpService.check', () => {
  function withStoredCode(attemptsAfter = 1) {
    const ctx = setup();
    ctx.repository.findActive.mockResolvedValue({
      id: 'otp-1',
      codeHash: ctx.hasher.hashOtp('123456'),
      attempts: attemptsAfter - 1,
    });
    ctx.repository.reserveAttempt.mockResolvedValue({
      attempts: attemptsAfter,
      codeHash: ctx.hasher.hashOtp('123456'),
    });
    return ctx;
  }

  it('takes an attempt first, then returns the id for the right code', async () => {
    const { repository, service } = withStoredCode();
    await expect(
      service.check('a@b.vn', 'VERIFY_EMAIL', '123456', NOW),
    ).resolves.toBe('otp-1');
    expect(repository.reserveAttempt).toHaveBeenCalledWith('otp-1', 5, NOW);
  });

  it('accepts the right code on the 5th attempt', async () => {
    const { service } = withStoredCode(5);
    await expect(
      service.check('a@b.vn', 'VERIFY_EMAIL', '123456', NOW),
    ).resolves.toBe('otp-1');
  });

  it('says how many attempts are left after a wrong code', async () => {
    const { service } = withStoredCode(1);
    const error = await expectAppError(
      service.check('a@b.vn', 'VERIFY_EMAIL', '000000', NOW),
      ErrorCode.OTP_INVALID,
    );
    expect(error.details).toEqual({ attemptsLeft: 4 });
  });

  it('never compares the code when no attempt could be taken', async () => {
    const { repository, hasher, service } = withStoredCode();
    repository.reserveAttempt.mockResolvedValue(null);
    const matches = jest.spyOn(hasher, 'matches');
    const error = await expectAppError(
      service.check('a@b.vn', 'VERIFY_EMAIL', '123456', NOW),
      ErrorCode.OTP_INVALID,
    );
    expect(error.details).toEqual({ attemptsLeft: 0 });
    expect(matches).not.toHaveBeenCalled();
  });

  it('refuses when no usable code exists: expired, used, or of another purpose', async () => {
    // The repository only returns unexpired, unused codes of the requested purpose.
    const { repository, service } = setup();
    repository.findActive.mockResolvedValue(null);

    await expectAppError(
      service.check('a@b.vn', 'RESET_PASSWORD', '123456', NOW),
      ErrorCode.OTP_INVALID,
    );
    expect(repository.findActive).toHaveBeenCalledWith(
      'a@b.vn',
      'RESET_PASSWORD',
      NOW,
    );
    expect(repository.reserveAttempt).not.toHaveBeenCalled();
  });
});

describe('OtpService.consume', () => {
  it('passes when the code is still unused', async () => {
    const { repository, service } = setup();
    repository.consume.mockResolvedValue(true);
    await expect(service.consume(tx, 'otp-1', NOW)).resolves.toBeUndefined();
  });

  it('refuses when another request used the code first', async () => {
    const { repository, service } = setup();
    repository.consume.mockResolvedValue(false);
    await expectAppError(
      service.consume(tx, 'otp-1', NOW),
      ErrorCode.OTP_INVALID,
    );
  });
});
