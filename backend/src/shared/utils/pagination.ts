import { z } from 'zod';

/** Spread into a list endpoint's query schema: `z.strictObject({ ...paginationShape, q: ... })`. */
export const paginationShape = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};

export interface PageQuery {
  page: number;
  pageSize: number;
}

export interface PageMeta extends PageQuery {
  total: number;
  totalPages: number;
}

/** Return this from a list endpoint; the envelope interceptor moves `meta` next to `data`. */
export class Paginated<T> {
  readonly meta: PageMeta;

  constructor(
    readonly items: T[],
    total: number,
    { page, pageSize }: PageQuery,
  ) {
    this.meta = {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }
}

export const toSkipTake = ({ page, pageSize }: PageQuery) => ({
  skip: (page - 1) * pageSize,
  take: pageSize,
});
