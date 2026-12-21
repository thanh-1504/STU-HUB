import { Injectable, Logger } from '@nestjs/common';
import { MailService } from '../../core/mail/mail.service';
import { TransactionService } from '../../core/prisma/transaction.service';
import type { OtpPurpose } from '../../generated/prisma/enums';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { CatalogService } from '../catalog/catalog.service';
import { UsersService } from '../users/users.service';
import { CODE_SENT_MESSAGE, PASSWORD_RESET_MESSAGE } from './auth.constants';
import type { ClientInfo, SignedIn } from './auth.types';
import { isDisposableEmail } from './disposable-email';
import type {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResendOtpDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';
import { HashingService } from './hashing.service';
import { LoginAttemptsService } from './login-attempts.service';
import { buildOtpMail } from './otp-mail';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private readonly users: UsersService,
    private readonly catalog: CatalogService,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly hashing: HashingService,
    private readonly loginAttempts: LoginAttemptsService,
    private readonly mail: MailService,
    private readonly tx: TransactionService,
  ) {}

  async register(
    dto: RegisterDto,
    client: ClientInfo,
  ): Promise<{ email: string; alreadySent: boolean }> {
    const email = dto.email.trim().toLowerCase();
    if (isDisposableEmail(email)) {
      throw new AppException(ErrorCode.DISPOSABLE_EMAIL);
    }
    if (!(await this.catalog.findSelectableFaculty(dto.facultyId))) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, [
        { field: 'facultyId', issue: 'not_found' },
      ]);
    }
    const passwordHash = await this.hashing.hashPassword(dto.password);
    const code = await this.tx.run(async (tx) => {
      await this.otp.lockEmail(tx, email);
      const existing = await this.users.findCredentialsByEmail(email, tx);
      if (existing?.emailVerifiedAt)
        throw new AppException(ErrorCode.EMAIL_TAKEN);
      const details = {
        email,
        displayName: dto.displayName,
        facultyId: dto.facultyId,
        passwordHash,
      };
      if (!existing) {
        await this.users.createUnverified(tx, details);
      } else if (await this.otp.hasActive(tx, email, 'VERIFY_EMAIL')) {
        return null;
      } else if (!(await this.users.replaceUnverified(tx, details))) {
        throw new AppException(ErrorCode.EMAIL_TAKEN);
      }
      return this.otp.issue(tx, email, 'VERIFY_EMAIL', client.ip);
    });

    if (code === null) return { email, alreadySent: true };
    await this.sendCode(email, 'VERIFY_EMAIL', code);
    return { email, alreadySent: false };
  }

  async verifyEmail(
    dto: VerifyEmailDto,
    client: ClientInfo,
  ): Promise<SignedIn> {
    const user = await this.users.findCredentialsByEmail(dto.email);
    if (!user || user.emailVerifiedAt) {
      throw new AppException(ErrorCode.OTP_INVALID, { attemptsLeft: 0 });
    }
    if (user.status === 'BANNED')
      throw new AppException(ErrorCode.ACCOUNT_BANNED);

    const otpId = await this.otp.check(dto.email, 'VERIFY_EMAIL', dto.code);
    const refreshToken = await this.tx.run(async (tx) => {
      await this.otp.lockEmail(tx, dto.email);
      await this.otp.consume(tx, otpId);
      if (!(await this.users.markVerified(tx, user.id, new Date()))) {
        throw new AppException(ErrorCode.OTP_INVALID, { attemptsLeft: 0 });
      }
      return this.tokens.issueRefreshToken(tx, user.id, client.userAgent);
    });
    this.logger.log(`email verified userId=${user.id}`);
    return this.signedIn(user.id, refreshToken);
  }

  async login(dto: LoginDto, client: ClientInfo): Promise<SignedIn> {
    const blockedFor = this.loginAttempts.reserve(dto.email);
    if (blockedFor > 0) {
      throw new AppException(ErrorCode.RATE_LIMITED, {
        retryAfterSec: blockedFor,
      });
    }
    const user = await this.users.findCredentialsByEmail(dto.email);
    const passwordOk = user
      ? await this.hashing.verifyPassword(dto.password, user.passwordHash)
      : await this.hashing.burnTime(dto.password).then(() => false);
    if (!user || !passwordOk) {
      throw new AppException(ErrorCode.INVALID_CREDENTIALS);
    }
    this.loginAttempts.clear(dto.email);

    if (user.status === 'BANNED')
      throw new AppException(ErrorCode.ACCOUNT_BANNED);
    if (!user.emailVerifiedAt) {
      throw new AppException(
        ErrorCode.EMAIL_NOT_VERIFIED,
        await this.sendVerifyCodeOnLogin(dto.email, client),
      );
    }

    const refreshToken = await this.tx.run((tx) =>
      this.tokens.issueRefreshToken(tx, user.id, client.userAgent),
    );
    this.logger.log(`signed in userId=${user.id}`);
    return this.signedIn(user.id, refreshToken);
  }

  async forgotPassword(
    dto: ForgotPasswordDto,
    client: ClientInfo,
  ): Promise<{ message: string }> {
    const user = await this.users.findCredentialsByEmail(dto.email);
    if (user && !user.emailVerifiedAt) {
      throw new AppException(ErrorCode.EMAIL_NOT_VERIFIED);
    }
    if (user?.status === 'ACTIVE') {
      await this.issueAndSend(dto.email, 'RESET_PASSWORD', client);
    }
    return { message: CODE_SENT_MESSAGE };
  }

  async resendOtp(
    dto: ResendOtpDto,
    client: ClientInfo,
  ): Promise<{ message: string }> {
    const user = await this.users.findCredentialsByEmail(dto.email);
    const eligible =
      user?.status === 'ACTIVE' &&
      (dto.purpose === 'VERIFY_EMAIL'
        ? !user.emailVerifiedAt
        : !!user.emailVerifiedAt);
    if (eligible) await this.issueAndSend(dto.email, dto.purpose, client);
    return { message: CODE_SENT_MESSAGE };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    const user = await this.users.findCredentialsByEmail(dto.email);
    if (!user || !user.emailVerifiedAt || user.status !== 'ACTIVE') {
      throw new AppException(ErrorCode.OTP_INVALID, { attemptsLeft: 0 });
    }
    const otpId = await this.otp.check(dto.email, 'RESET_PASSWORD', dto.code);
    const passwordHash = await this.hashing.hashPassword(dto.password);
    await this.tx.run(async (tx) => {
      await this.otp.consume(tx, otpId);
      await this.users.setPasswordHash(tx, user.id, passwordHash);
      await this.tokens.revokeAllOfUser(user.id, tx);
    });
    this.loginAttempts.clear(dto.email);
    this.logger.log(`password reset userId=${user.id}`);
    return { message: PASSWORD_RESET_MESSAGE };
  }

  async refresh(
    refreshToken: string | undefined,
    client: ClientInfo,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    if (!refreshToken) throw new AppException(ErrorCode.REFRESH_TOKEN_INVALID);
    const session = await this.tokens.rotate(refreshToken, client.userAgent);

    const state = await this.users.findAuthState(session.userId);
    if (!state || state.status === 'BANNED') {
      await this.tokens.revokeFamily(session.familyId);
      throw new AppException(
        state ? ErrorCode.ACCOUNT_BANNED : ErrorCode.REFRESH_TOKEN_INVALID,
      );
    }
    return {
      accessToken: this.tokens.signAccessToken({
        id: state.id,
        role: state.role,
      }),
      refreshToken: session.refreshToken,
    };
  }

  async logout(refreshToken: string | undefined): Promise<null> {
    if (refreshToken) await this.tokens.revokeByToken(refreshToken);
    return null;
  }

  async logoutAll(userId: string): Promise<null> {
    await this.tokens.revokeAllOfUser(userId);
    this.logger.log(`signed out everywhere userId=${userId}`);
    return null;
  }

  private async signedIn(
    userId: string,
    refreshToken: string,
  ): Promise<SignedIn> {
    const user = await this.users.getProfile(userId);
    return {
      accessToken: this.tokens.signAccessToken({
        id: user.id,
        role: user.role,
      }),
      user,
      refreshToken,
    };
  }

  /**
   * Right password, unverified email: send a new code unless one was sent moments ago
   * (that one still works). The details tell the client which happened.
   */
  private async sendVerifyCodeOnLogin(email: string, client: ClientInfo) {
    try {
      await this.issueAndSend(email, 'VERIFY_EMAIL', client);
      return { codeSent: true };
    } catch (error) {
      if (
        !(error instanceof AppException) ||
        error.code !== ErrorCode.RATE_LIMITED
      )
        throw error;
      const details = error.details;
      const wait =
        details &&
        !Array.isArray(details) &&
        typeof details.retryAfterSec === 'number'
          ? details.retryAfterSec
          : undefined;
      return { codeSent: false, resendAfterSec: wait };
    }
  }

  private async issueAndSend(
    email: string,
    purpose: OtpPurpose,
    client: ClientInfo,
  ) {
    const code = await this.tx.run(async (tx) => {
      await this.otp.lockEmail(tx, email);
      return this.otp.issue(tx, email, purpose, client.ip);
    });
    await this.sendCode(email, purpose, code);
  }

  /** After commit. A failed send is logged; the user can ask for a new code. */
  private async sendCode(email: string, purpose: OtpPurpose, code: string) {
    try {
      await this.mail.send(buildOtpMail(email, purpose, code));
    } catch (error) {
      this.logger.error(
        `otp mail failed purpose=${purpose}`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
