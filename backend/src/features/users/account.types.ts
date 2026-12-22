import type { UserRole, UserStatus } from '../../generated/prisma/enums';

export interface AccountFilters {
  q?: string;
  role?: UserRole;
  status?: UserStatus;
}

/** Only the given fields change. */
export interface AccountChanges {
  role?: UserRole;
  status?: UserStatus;
  isTrusted?: boolean;
}
