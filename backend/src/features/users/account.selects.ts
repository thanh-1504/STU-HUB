import { profileSelect } from './users.selects';

export const accountSelect = {
  ...profileSelect,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
} as const;
