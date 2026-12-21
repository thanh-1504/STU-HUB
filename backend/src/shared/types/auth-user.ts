import type { UserRole } from '../../generated/prisma/enums';

export interface AuthUser {
  id: string;
  role: UserRole;
}
