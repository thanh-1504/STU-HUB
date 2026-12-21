import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { displayNameSchema } from '../../users/dto/display-name';
import {
  emailSchema,
  otpCodeSchema,
  otpPurposeSchema,
  passwordSchema,
} from './fields';

export class RegisterDto extends createZodDto(
  z.strictObject({
    displayName: displayNameSchema,
    email: emailSchema,
    facultyId: z.uuid(),
    password: passwordSchema,
  }),
) {}

export class VerifyEmailDto extends createZodDto(
  z.strictObject({ email: emailSchema, code: otpCodeSchema }),
) {}

/** No password rules here: old passwords may predate them. */
export class LoginDto extends createZodDto(
  z.strictObject({ email: emailSchema, password: z.string().min(1).max(1024) }),
) {}

export class ResendOtpDto extends createZodDto(
  z.strictObject({ email: emailSchema, purpose: otpPurposeSchema }),
) {}

export class ForgotPasswordDto extends createZodDto(
  z.strictObject({ email: emailSchema }),
) {}

export class ResetPasswordDto extends createZodDto(
  z.strictObject({
    email: emailSchema,
    code: otpCodeSchema,
    password: passwordSchema,
  }),
) {}
