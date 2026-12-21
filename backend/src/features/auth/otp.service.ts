import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { Tx } from '../../core/prisma/prisma.types';
import type { OtpPurpose } from '../../generated/prisma/enums';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import {
  HOUR_MS,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_PER_EMAIL_PER_HOUR,
  OTP_MAX_PER_IP_PER_HOUR,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
} from './auth.constants';
import { rateLimited } from './auth.helpers';
import { HashingService } from './hashing.service';
import { OtpRepository } from './otp.repository';

@Injectable()
export class OtpService {
  constructor(
    private readonly repository: OtpRepository,
    private readonly hashing: HashingService,
  ) {}

  lockEmail(tx: Tx, email: string) {
    return this.repository.lockEmail(tx, email);
  }

  async issue(
    tx: Tx,
    email: string,
    purpose: OtpPurpose,
    ipAddress: string,
    now = new Date(),
  ): Promise<string> {
    const nowMs = now.getTime();
    const hourAgo = new Date(nowMs - HOUR_MS);
    const sent = await this.repository.findSentToEmailSince(email, hourAgo, tx);
    const latest = sent.at(-1);
    if (latest && nowMs - latest.getTime() < OTP_RESEND_COOLDOWN_MS) {
      throw rateLimited(latest.getTime() + OTP_RESEND_COOLDOWN_MS, nowMs);
    }
    if (sent.length >= OTP_MAX_PER_EMAIL_PER_HOUR) {
      const oldestCounted = sent[sent.length - OTP_MAX_PER_EMAIL_PER_HOUR];
      throw rateLimited(oldestCounted.getTime() + HOUR_MS, nowMs);
    }
    const fromIp = await this.repository.findOldestSentFromIpSince(
      ipAddress,
      hourAgo,
      tx,
    );
    if (fromIp.count >= OTP_MAX_PER_IP_PER_HOUR && fromIp.oldest) {
      throw rateLimited(fromIp.oldest.getTime() + HOUR_MS, nowMs);
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.repository.expireActive(tx, email, purpose, now);
    await this.repository.create(tx, {
      email,
      purpose,
      codeHash: this.hashing.hashOtp(code),
      expiresAt: new Date(nowMs + OTP_TTL_MS),
      ipAddress,
    });
    return code;
  }

  async check(
    email: string,
    purpose: OtpPurpose,
    code: string,
    now = new Date(),
  ) {
    const row = await this.repository.findActive(email, purpose, now);
    const reserved =
      row &&
      (await this.repository.reserveAttempt(row.id, OTP_MAX_ATTEMPTS, now));
    if (!row || !reserved) {
      throw new AppException(ErrorCode.OTP_INVALID, { attemptsLeft: 0 });
    }
    if (this.hashing.matches(reserved.codeHash, this.hashing.hashOtp(code))) {
      return row.id;
    }
    throw new AppException(ErrorCode.OTP_INVALID, {
      attemptsLeft: OTP_MAX_ATTEMPTS - reserved.attempts,
    });
  }

  /** True while an unused, unexpired code of this purpose exists for the email. */
  async hasActive(
    tx: Tx,
    email: string,
    purpose: OtpPurpose,
    now = new Date(),
  ) {
    return (await this.repository.findActive(email, purpose, now, tx)) !== null;
  }

  async consume(tx: Tx, id: string, now = new Date()) {
    if (!(await this.repository.consume(tx, id, OTP_MAX_ATTEMPTS, now))) {
      throw new AppException(ErrorCode.OTP_INVALID, { attemptsLeft: 0 });
    }
  }
}
