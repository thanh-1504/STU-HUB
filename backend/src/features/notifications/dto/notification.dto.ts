import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginationShape } from '../../../shared/utils/pagination';

export const listNotificationsSchema = z.strictObject(paginationShape);

export class ListNotificationsDto extends createZodDto(
  listNotificationsSchema,
) {}

export const readAllSchema = z.strictObject({
  /** `createdAt` of the newest notification on the screen. */
  before: z.iso.datetime(),
});

export class ReadAllDto extends createZodDto(readAllSchema) {}
