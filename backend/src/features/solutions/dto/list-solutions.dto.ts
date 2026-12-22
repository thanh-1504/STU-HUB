import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SolutionStatus } from '../../../generated/prisma/enums';
import { paginationShape } from '../../../shared/utils/pagination';

export const listSolutionsSchema = z.strictObject({ ...paginationShape });

export const listOwnSolutionsSchema = z.strictObject({
  ...paginationShape,
  status: z.enum(SolutionStatus).optional(),
});

export class ListSolutionsDto extends createZodDto(listSolutionsSchema) {}
export class ListOwnSolutionsDto extends createZodDto(listOwnSolutionsSchema) {}
