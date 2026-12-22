import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'node:crypto';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { Prisma, PrismaClient } from '../src/generated/prisma/client';

// Rules that live only in raw SQL migrations (DATABASE.md §8). Mocks cannot prove them.
describe('Database constraints (e2e)', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });

  afterAll(() => prisma.$disconnect());

  class Rollback extends Error {}

  /** Runs inside a transaction that is always rolled back, so no data is left behind. */
  async function withRollback(
    work: (tx: Prisma.TransactionClient, ids: Ids) => Promise<void>,
  ) {
    await prisma
      .$transaction(async (tx) => {
        await work(tx, await createBase(tx));
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
  }

  interface Ids {
    userId: string;
    resourceId: string;
  }

  async function createBase(tx: Prisma.TransactionClient): Promise<Ids> {
    const key = randomUUID();
    const user = await tx.user.create({
      data: {
        email: `${key}@example.com`,
        displayName: 'Test',
        passwordHash: '!no-password',
      },
    });
    const faculty = await tx.faculty.create({
      data: { code: key, name: 'Test', slug: key },
    });
    const subject = await tx.subject.create({
      data: {
        facultyId: faculty.id,
        code: key,
        name: 'Test',
        slug: key,
        kind: 'BOTH',
      },
    });
    const resource = await tx.resource.create({
      data: {
        type: 'EXAM',
        subjectId: subject.id,
        title: 'Đề thi Toán cao cấp',
        academicYear: 2026,
      },
    });
    return { userId: user.id, resourceId: resource.id };
  }

  it.each([
    ['toan cao cap', true],
    ['TOÁN', true],
    ['de thi', true],
    ['vat ly', false],
  ])('search "%s" → %s', (query, expected) =>
    withRollback(async (tx, { resourceId }) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM resources
        WHERE id = ${resourceId}::uuid
          AND search_vector @@ plainto_tsquery('simple', immutable_search_text(${query}))`;
      expect(rows).toHaveLength(expected ? 1 : 0);
    }),
  );

  it('refuses a 6-star rating', () =>
    withRollback(async (tx, ids) => {
      await expect(
        tx.documentRating.create({ data: { ...ids, stars: 6 } }),
      ).rejects.toThrow('document_ratings_stars_check');
    }));

  it('refuses a second AI solution but allows community ones', () =>
    withRollback(async (tx, { resourceId }) => {
      const add = (source: 'AI' | 'COMMUNITY') =>
        tx.solution.create({ data: { resourceId, source, contentMd: '' } });
      await add('COMMUNITY');
      await add('COMMUNITY');
      await add('AI');
      await expect(add('AI')).rejects.toMatchObject({ code: 'P2002' });
    }));

  it('refuses a solution removal reason without a removal', () =>
    withRollback(async (tx, { resourceId }) => {
      await tx.solution.create({
        data: { resourceId, contentMd: '', removedAt: new Date() },
      });
      await expect(
        tx.solution.create({
          data: { resourceId, contentMd: '', removalReason: 'x' },
        }),
      ).rejects.toThrow('solutions_removal_check');
    }));

  it('refuses a report with two targets', () =>
    withRollback(async (tx, { resourceId }) => {
      const solution = await tx.solution.create({
        data: { resourceId, contentMd: '' },
      });
      await expect(
        tx.report.create({
          data: { resourceId, solutionId: solution.id, reason: 'SPAM' },
        }),
      ).rejects.toThrow('reports_one_target_check');
    }));

  it('refuses a report without a target', () =>
    withRollback(async (tx) => {
      await expect(
        tx.report.create({ data: { reason: 'SPAM' } }),
      ).rejects.toThrow('reports_one_target_check');
    }));

  it('refuses a multiple-choice exam question without an answer', () =>
    withRollback(async (tx, { resourceId }) => {
      const key = await tx.examKey.create({
        data: { resourceId, model: 'test', promptVersion: 1 },
      });
      await expect(
        tx.examQuestion.create({
          data: {
            examKeyId: key.id,
            position: 1,
            type: 'MCQ',
            question: '?',
            options: ['a', 'b'],
            answerSource: 'AI',
            maxPoints: 1000,
          },
        }),
      ).rejects.toThrow('exam_questions_mcq_check');
    }));
});
