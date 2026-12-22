import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const voteSchema = z.strictObject({
  value: z.union([z.literal(1), z.literal(-1)]),
});

export class VoteDto extends createZodDto(voteSchema) {}
