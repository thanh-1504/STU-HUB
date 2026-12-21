import type { UserResponse } from '../users/dto/user.response';

export interface ClientInfo {
  ip: string;
  userAgent: string | null;
}

export interface SignedIn {
  accessToken: string;
  user: UserResponse;
  refreshToken: string;
}

export interface RotatedSession {
  userId: string;
  familyId: string;
  refreshToken: string;
}

export type RotateOutcome =
  { ok: true; session: RotatedSession } | { ok: false; reused: boolean };

export interface Entry {
  failures: number;
  resetAt: number;
}
