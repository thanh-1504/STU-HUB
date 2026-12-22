import type { UserStatus } from '../../../generated/prisma/enums';
import { toUserResponse, type UserResponse } from './user.response';

/** For admins only: the one response that holds other people's email. */
export interface AccountResponse extends UserResponse {
  status: UserStatus;
  emailVerified: boolean;
  createdAt: string;
}

interface AccountRow extends UserResponse {
  status: UserStatus;
  emailVerifiedAt: Date | null;
  createdAt: Date;
}

export function toAccountResponse(row: AccountRow): AccountResponse {
  return {
    ...toUserResponse(row),
    status: row.status,
    emailVerified: row.emailVerifiedAt !== null,
    createdAt: row.createdAt.toISOString(),
  };
}
