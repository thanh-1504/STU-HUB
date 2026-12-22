import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const ratingSchema = z.strictObject({ stars: z.int().min(1).max(5) });

export class RatingDto extends createZodDto(ratingSchema) {}
