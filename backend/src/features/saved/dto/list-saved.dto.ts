import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginationShape } from '../../../shared/utils/pagination';

export const listSavedSchema = z.strictObject(paginationShape);

export class ListSavedDto extends createZodDto(listSavedSchema) {}
