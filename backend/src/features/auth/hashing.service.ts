import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare, hash } from 'bcryptjs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../../config/env';
import { BCRYPT_COST } from './auth.constants';

@Injectable()
export class HashingService {
  private readonly secret: string;
  private dummyHash: Promise<string> | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.secret = config.get('OTP_HASH_SECRET', { infer: true });
  }

  hashPassword(password: string): Promise<string> {
    return hash(password, BCRYPT_COST);
  }

  async verifyPassword(
    password: string,
    passwordHash: string,
  ): Promise<boolean> {
    if (!passwordHash.startsWith('$2')) {
      await this.burnTime(password);
      return false;
    }
    return compare(password, passwordHash);
  }

  async burnTime(password: string): Promise<void> {
    this.dummyHash ??= hash('stu-hub-dummy-password', BCRYPT_COST);
    await compare(password, await this.dummyHash);
  }

  hashOtp(code: string): string {
    return this.hmac(`otp:${code}`);
  }

  hashRefreshToken(token: string): string {
    return this.hmac(`refresh:${token}`);
  }

  matches(expectedHash: string, actualHash: string): boolean {
    const a = Buffer.from(expectedHash, 'hex');
    const b = Buffer.from(actualHash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private hmac(value: string): string {
    return createHmac('sha256', this.secret).update(value).digest('hex');
  }
}
