import type { SubjectKind } from '../../generated/prisma/enums';

export interface NewSubject {
  facultyId: string;
  code: string;
  name: string;
  slug: string;
  kind: SubjectKind;
}

export type SubjectChanges = Partial<Omit<NewSubject, 'slug'>>;
