export const profileSelect = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  isTrusted: true,
  faculty: { select: { id: true, code: true, name: true, slug: true } },
} as const;
