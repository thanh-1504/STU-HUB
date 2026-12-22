import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { UserRole, UserStatus } from '../../../generated/prisma/enums';
import { paginationShape } from '../../../shared/utils/pagination';

/** Room for the longest email address. */
const SEARCH_MAX_LENGTH = 254;

export const listUsersSchema = z.strictObject({
  ...paginationShape,
  // PostgreSQL refuses the null character; no other control character is useful either.
  q: z
    .string()
    .normalize('NFC')
    .trim()
    .max(SEARCH_MAX_LENGTH)
    .regex(/^\P{Cc}*$/u)
    .optional(),
  role: z.enum(UserRole).optional(),
  status: z.enum(UserStatus).optional(),
});

export const updateUserSchema = z
  .strictObject({
    role: z.enum(UserRole).optional(),
    status: z.enum(UserStatus).optional(),
    isTrusted: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: 'at least one field is required',
  });

export class ListUsersDto extends createZodDto(listUsersSchema) {}
export class UpdateUserDto extends createZodDto(updateUserSchema) {}
