import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { Prisma } from '../../generated/prisma/client';
import type { ResourceType } from '../../generated/prisma/enums';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import type { PublicFilters, PublicSort } from './resources.types';
import { publicDetailSelect, publicListSelect } from './resources.selects';

/** Everyone may read what comes out of here, so every query keeps to APPROVED resources. */
const PUBLIC_ONLY = Prisma.sql`r.status = 'APPROVED'`;

/** Ends with the id, so equal rows keep one order and no page repeats or skips any. */
const ORDER_BY: Record<PublicSort, Prisma.Sql> = {
  '-createdAt': Prisma.sql`r.created_at DESC, r.id DESC`,
  '-ratingAvg': Prisma.sql`r.rating_avg DESC, r.rating_count DESC, r.created_at DESC, r.id DESC`,
};

/**
 * Subjects with the words of their name and code. `OFFSET 0` keeps PostgreSQL from
 * computing the words again for every resource (2 s instead of ms on 10,000 rows).
 */
const SUBJECTS_WITH_WORDS = Prisma.sql`(
  SELECT id, faculty_id, to_tsvector('simple', immutable_search_text(
    name || ' ' || code
  )) AS words
  FROM subjects OFFSET 0
)`;

@Injectable()
export class PublicResourcesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** SQL by hand, because Prisma cannot query the tsvector column. */
  async findPage(
    filters: PublicFilters,
    sort: PublicSort,
    page: PageQuery,
    tx: Tx = this.prisma,
  ) {
    const from = Prisma.sql`
      FROM resources r
      JOIN ${filters.q ? SUBJECTS_WITH_WORDS : Prisma.sql`subjects`} s ON s.id = r.subject_id
      JOIN faculties f ON f.id = s.faculty_id
      WHERE ${Prisma.join(toConditions(filters), ' AND ')}`;
    const { skip, take } = toSkipTake(page);
    const [ids, [{ total }]] = await Promise.all([
      tx.$queryRaw<{ id: string }[]>`
        SELECT r.id ${from} ORDER BY ${ORDER_BY[sort]} LIMIT ${take} OFFSET ${skip}`,
      tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`,
    ]);
    return [await this.findCards(ids, tx), total] as const;
  }

  findById(id: string, tx: Tx = this.prisma) {
    return tx.resource.findFirst({
      where: { id, status: 'APPROVED' },
      select: publicDetailSelect,
    });
  }

  findType(id: string, tx: Tx = this.prisma) {
    return tx.resource.findFirst({
      where: { id, status: 'APPROVED' },
      select: { type: true },
    });
  }

  async findUploaderId(id: string, tx: Tx = this.prisma) {
    const row = await tx.resource.findFirst({
      where: { id, status: 'APPROVED' },
      select: { uploaderId: true },
    });
    return row?.uploaderId ?? null;
  }

  /**
   * Holds a public resource until the transaction ends, so ratings of it run one after
   * another. Undefined when it is missing or not public.
   */
  async lockPublic(id: string, tx: Tx) {
    const rows = await tx.$queryRaw<
      { type: ResourceType; uploaderId: string | null }[]
    >`
      SELECT r.type, r.uploader_id AS "uploaderId" FROM resources r
      WHERE r.id = ${id}::uuid AND ${PUBLIC_ONLY}
      FOR UPDATE`;
    return rows.at(0);
  }

  /** `ratingAvg` is stored with 2 decimals; the stored values come back. */
  setRating(id: string, ratingAvg: number, ratingCount: number, tx: Tx) {
    return tx.resource.update({
      where: { id },
      data: { ratingAvg: ratingAvg.toFixed(2), ratingCount },
      select: { ratingAvg: true, ratingCount: true },
    });
  }

  /**
   * SQL by hand: an update through Prisma would also change `updatedAt`, the version
   * moderators approve. Undefined when the resource is missing or not public.
   */
  async addView(id: string, tx: Tx = this.prisma) {
    const rows = await tx.$queryRaw<{ viewCount: number }[]>`
      UPDATE resources r SET view_count = r.view_count + 1
      WHERE r.id = ${id}::uuid AND ${PUBLIC_ONLY}
      RETURNING r.view_count AS "viewCount"`;
    return rows.at(0)?.viewCount;
  }

  async findViewCount(id: string, tx: Tx = this.prisma) {
    const row = await tx.resource.findFirst({
      where: { id, status: 'APPROVED' },
      select: { viewCount: true },
    });
    return row?.viewCount;
  }

  /** The cards in the order of `ids`; those that are not public are left out. */
  findPublicCards(ids: string[], tx: Tx = this.prisma) {
    return this.findCards(
      ids.map((id) => ({ id })),
      tx,
    );
  }

  /** Other resources of the subject: the same type first, then the newest. */
  async findRelated(
    resource: { id: string; type: ResourceType; subject: { id: string } },
    limit: number,
    tx: Tx = this.prisma,
  ) {
    const ids = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM resources r
      WHERE ${PUBLIC_ONLY}
        AND r.subject_id = ${resource.subject.id}::uuid
        AND r.id <> ${resource.id}::uuid
      ORDER BY (r.type = ${resource.type}::"ResourceType") DESC,
        r.academic_year DESC, r.created_at DESC, r.id DESC
      LIMIT ${limit}`;
    return this.findCards(ids, tx);
  }

  /** The cards in the order of `ids`. One withdrawn from view in the meantime is left out. */
  private async findCards(ids: { id: string }[], tx: Tx) {
    const rows = await tx.resource.findMany({
      where: { id: { in: ids.map(({ id }) => id) }, status: 'APPROVED' },
      select: publicListSelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap(({ id }) => byId.get(id) ?? []);
  }
}

function toConditions(filters: PublicFilters): Prisma.Sql[] {
  const { subjectId, lecturerId, faculty, type, examTerm } = filters;
  const conditions = [PUBLIC_ONLY];
  if (subjectId) conditions.push(Prisma.sql`r.subject_id = ${subjectId}::uuid`);
  if (lecturerId)
    conditions.push(Prisma.sql`r.lecturer_id = ${lecturerId}::uuid`);
  if (faculty) conditions.push(Prisma.sql`f.slug = ${faculty}`);
  if (type) conditions.push(Prisma.sql`r.type = ${type}::"ResourceType"`);
  if (examTerm)
    conditions.push(Prisma.sql`r.exam_term = ${examTerm}::"ExamTerm"`);
  if (filters.year !== undefined)
    conditions.push(Prisma.sql`r.academic_year = ${filters.year}::int`);
  if (filters.semester !== undefined)
    conditions.push(Prisma.sql`r.semester = ${filters.semester}::int`);
  if (filters.hasSolution !== undefined) {
    const exists = Prisma.sql`EXISTS (
      SELECT 1 FROM solutions x WHERE x.resource_id = r.id AND x.status = 'APPROVED'
    )`;
    conditions.push(filters.hasSolution ? exists : Prisma.sql`NOT ${exists}`);
  }
  if (filters.q) conditions.push(matches(filters.q));
  return conditions;
}

/**
 * Every word must appear in the title, description, subject name or code, or year.
 * `immutable_search_text` drops accents and splits at - _ . and /, here as in the column.
 * `array_to_tsvector` takes the year as it is, which is much cheaper than parsing it.
 */
function matches(q: string): Prisma.Sql {
  return Prisma.sql`(
    r.search_vector || s.words || array_to_tsvector(ARRAY[r.academic_year::text])
  ) @@ plainto_tsquery('simple', immutable_search_text(${q}))`;
}
