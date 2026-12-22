import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** `updatedAt` of the detail the moderator read: a later edit makes the approval fail. */
export const approveResourceSchema = z.strictObject({
  updatedAt: z.iso.datetime(),
});

export class ApproveResourceDto extends createZodDto(approveResourceSchema) {}
