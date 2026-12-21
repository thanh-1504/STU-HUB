import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { map, Observable } from 'rxjs';
import { PageMeta, Paginated } from '../utils/pagination';

export interface SuccessEnvelope {
  success: true;
  data: unknown;
  meta?: PageMeta;
}

@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler<unknown>,
  ): Observable<SuccessEnvelope> {
    return next
      .handle()
      .pipe(
        map((value) =>
          value instanceof Paginated
            ? { success: true, data: value.items, meta: value.meta }
            : { success: true, data: value ?? null },
        ),
      );
  }
}
