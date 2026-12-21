import type { UserRole } from '../../../generated/prisma/enums';

export interface UserResponse {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isTrusted: boolean;
  faculty: { id: string; code: string; name: string; slug: string } | null;
}

export function toUserResponse(row: UserResponse): UserResponse {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    isTrusted: row.isTrusted,
    faculty: row.faculty && {
      id: row.faculty.id,
      code: row.faculty.code,
      name: row.faculty.name,
      slug: row.faculty.slug,
    },
  };
}
