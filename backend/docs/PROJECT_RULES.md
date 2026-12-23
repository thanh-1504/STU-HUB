# Backend Project Rules — STU HUB

> How we write backend code. Structure and module dependencies: `ARCHITECTURE.md`. Envelope, error codes, endpoints: `docs/API_SPEC.md` at the repo root.

## 1. Tech stack

NestJS 11 · TypeScript 5 strict · Prisma 7 · PostgreSQL 17 · Zod (`nestjs-zod`) · passport-jwt · bcryptjs · `@nestjs/throttler` · pg-boss · Resend · Jest

## 2. Naming

| Element | Convention | Example |
|---|---|---|
| Folders, files | kebab-case | `mock-exams/`, `create-quiz.dto.ts` |
| Classes | PascalCase | `QuizzesService`, `CreateQuizDto` |
| Zod schemas | camelCase + `Schema` | `createQuizSchema` |
| Functions, variables | camelCase | `findPublicById()`, `pageFrom` |
| Constants | UPPER_SNAKE_CASE | `MAX_FILES_PER_RESOURCE` |
| Types | PascalCase, no `I` prefix | `AuthUser` |
| Error codes | UPPER_SNAKE_CASE, descriptive | `DUPLICATE_FILE` |
| Repository methods | say what they return | `findPublic*` = `APPROVED` only, `countCreatedToday` |

Database naming is in `DATABASE.md` §2.

## 3. Who owns which table

**Only the owner's repository writes to a table.** Others call the owner's service. A repository may read another feature's table through a relation (e.g. the caller's vote next to a solution), never write to it.

| Feature | Owns |
|---|---|
| `auth` | `OtpCode`, `RefreshToken`; the global guard. Changes users only through `UsersService` |
| `users` | `User`; account deletion and bans (`AccountModule`) |
| `catalog` | `Faculty`, `Subject`, `Lecturer` |
| `upload` | no table: presigned URLs, file checks, virus scan |
| `resources` | `Resource`, `ResourceFile`, `ResourceFilePage`, `ResourceDownload` |
| `solutions` | `Solution`, `SolutionImage` |
| `voting` | `SolutionVote`, `DocumentRating` |
| `comments` | `Comment` |
| `saved` | `SavedResource` |
| `notifications` | `Notification`; the Socket.IO signal |
| `quizzes` | `Quiz`, `QuizQuestion`, `QuizAttempt` |
| `mock-exams` | `ExamKey`, `ExamQuestion`, `MockExamAttempt`, `MockExamAnswer` |
| `moderation` | `ModerationReview` (`SubmissionModule`) |
| `reports` | `Report` |
| `donations` | `Donation`, `CostRecord`; the transparency pages |
| `ai` | no table: prompts, Gemini calls, output validation |

When one transaction spans two owners, the calling service opens it and passes `tx` to the other service: `voting` saves the vote, then calls `solutions.applyScoreChange(tx, ...)`.

## 4. Code patterns

### Input DTO (Zod)

```ts
// dto/create-quiz.dto.ts
export const createQuizSchema = z
  .strictObject({
    fileId: z.uuid(),
    pageFrom: z.int().min(1).optional(),
    pageTo: z.int().min(1).optional(),
    label: z.string().trim().min(1).max(100).optional(),
  })
  .refine((v) => (v.pageFrom === undefined) === (v.pageTo === undefined), {
    error: 'pageFrom and pageTo go together',
    path: ['pageTo'],
  });

export class CreateQuizDto extends createZodDto(createQuizSchema) {}
```

- Always `strictObject`: unknown fields are an error, not silently dropped.
- Query parameters arrive as strings: use `z.coerce.number()` for numbers. Don't use `z.coerce.boolean()`, because `"false"` becomes `true`; use `z.stringbool()`.
- The DTO checks shape. Rules that need the database belong in the service.

### AI output (Zod)

```ts
const quizQuestionSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).length(4),
  correctIndex: z.int().min(0).max(3),
  explanation: z.string().optional(),
});
```

Use `safeParse`. Invalid output is a failed call: store nothing and let the caller mark the row as failed.

### Service and errors

```ts
async getOrGenerate(resourceId: string, dto: CreateQuizDto, user: AuthUser) {
  const file = await this.resources.getApprovedFile(resourceId, dto.fileId); // NOT_FOUND
  const scope = resolveScope(file, dto);                                     // INVALID_PAGE_RANGE

  const existing = await this.quizRepo.findByScope(scope);
  if (existing?.status === 'READY') return existing;

  await this.assertDailyLimit(user.id);                                      // AI_DAILY_LIMIT
  const quiz = await this.claim(scope, user.id); // insert or conditional update; handles P2002
  await this.jobs.enqueue('generate-quiz', { quizId: quiz.id });
  return quiz;                                   // controller answers 202
}
```

- Throw `new AppException(ErrorCode.X, details?)`, never `HttpException` or free text.
- `claim` returns the running row when someone else is already generating, and does not enqueue a second job for it.

### Repository

```ts
@Injectable()
export class QuizzesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByScope(scope: QuizScope, tx: Tx = this.prisma) {
    return tx.quiz.findUnique({ where: { fileId_pageFrom_pageTo_promptVersion: scope } });
  }
}
```

### Routes and the caller

```ts
@Controller('me')
export class UsersController {
  @Get()                                   // signed in by default
  getMe(@CurrentUser() user: AuthUser) { ... }
}

@Public() @Get('faculties') list() { ... } // guests too
@Roles('MODERATOR', 'ADMIN') @Post('mod/resources/:id/approve') approve() { ... }
```

- Import `AuthUser` with `import type`: it appears in a decorated signature, and `isolatedModules` requires it.
- Rate limits: `@Throttle({ default: { limit, ttl } })` per IP or user; per-email and per-item limits belong in the service.

### Logging

One `Logger` per service. Log ids and outcomes (`quiz ready quizId=...`). Never log emails, OTP codes, tokens, presigned URLs, file content or AI prompts.

## 5. Do and don't

| ❌ Don't | ✅ Do |
|---|---|
| Import another feature's repository or internal file | Import its module, use its exported service |
| Put logic in a controller | Put it in the service |
| Call `prisma.*` in a service | Add a repository method |
| Break a loop with `forwardRef` | Split out a low-level module |
| Call Gemini from any feature but `ai` | Check, claim, then call the `ai` service |
| Use in-memory events for work that must happen | Enqueue a job |
| Call R2, Gemini or mail inside a transaction | Call before it, or after commit |
| Return a Prisma object | Map it to a response DTO |
| Rely on check-then-insert | Keep the unique constraint and handle `P2002` |
| Read `process.env` in a feature | Use the typed config |
| Use `any` or `as` to silence an error | Use `unknown` and parse it |

## 6. Tests (Jest)

Test what would hurt if it broke. There is no coverage target.

| Must have tests | Optional |
|---|---|
| `auth`, `upload`, `moderation`, `solutions`, `voting`, `quizzes`, `mock-exams`, account deletion and bans, daily AI limits, who can see content that is not `APPROVED` | `catalog`, `donations`, simple CRUD |

- File: `tests/<name>.service.spec.ts` inside the feature. Mock repositories and `core`; never call real Gemini, R2, ClamAV or mail.
- For each rule, test one allowed and one refused case, and check the `ErrorCode`.
- For everything that calls `ai`: a stored result means **no** AI call, and two requests at once mean **one** call.
- Constraints and conditional updates need a real PostgreSQL test database; mocks cannot prove them.

```ts
it('returns the stored quiz without calling AI', async () => {
  quizRepo.findByScope.mockResolvedValue(readyQuiz);

  const result = await service.getOrGenerate(resourceId, dto, user);

  expect(result).toEqual(readyQuiz);
  expect(jobs.enqueue).not.toHaveBeenCalled();
});
```

## 7. Git

- Branches: `feature/quizzes-page-range`, `fix/auth-refresh-reuse`, `refactor/...`, `docs/...`.
- Commits: `feat: ...`, `fix: ...`, `refactor: ...`, `test: ...`, `docs: ...`. One topic per commit.
- Commit `schema.prisma` together with its migration and the `DATABASE.md` update.
- Before merging: lint, typecheck and tests pass; `docs/API_SPEC.md` and `CONTEXT.md` are up to date.
