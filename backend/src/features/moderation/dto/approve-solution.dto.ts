import { createZodDto } from 'nestjs-zod';
import { approveResourceSchema } from './approve-resource.dto';

/** The same rule as for resources: approve the version that was read. */
export class ApproveSolutionDto extends createZodDto(approveResourceSchema) {}
