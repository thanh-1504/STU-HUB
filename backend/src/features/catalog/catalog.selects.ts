export const facultySelect = {
  id: true,
  code: true,
  name: true,
  slug: true,
  isGeneral: true,
} as const;

const publicExamCount = {
  select: {
    resources: { where: { type: 'EXAM', status: 'APPROVED' } },
  },
} as const;

export const facultyListSelect = {
  ...facultySelect,
  subjects: { select: { _count: publicExamCount } },
} as const;

export const subjectSelect = {
  id: true,
  facultyId: true,
  code: true,
  name: true,
  slug: true,
  kind: true,
  _count: publicExamCount,
} as const;

export const lecturerSelect = {
  id: true,
  facultyId: true,
  name: true,
} as const;

export const subjectDetailSelect = {
  id: true,
  code: true,
  name: true,
  slug: true,
  kind: true,
  faculty: { select: facultySelect },
} as const;
