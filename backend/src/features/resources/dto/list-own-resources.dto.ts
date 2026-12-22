import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ResourceStatus } from '../../../generated/prisma/enums';
import { paginationShape } from '../../../shared/utils/pagination';

export const listOwnResourcesSchema = z.strictObject({
  ...paginationShape,
  status: z.enum(ResourceStatus).optional(),
});

export class ListOwnResourcesDto extends createZodDto(listOwnResourcesSchema) {}
