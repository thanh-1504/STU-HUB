# STU HUB

A platform for sharing past exams, study materials, community solutions and AI quizzes for students across the university's 8 faculties.
Stage: building the MVP, targeting production deploy. Users: students (any email, verified by OTP).

## Stack
- Frontend: React 19 + Vite, TypeScript strict, TailwindCSS v4, TanStack Query, Zustand, Axios, React Hook Form + Yup
- Backend: NestJS 11, Prisma 7, PostgreSQL 17, Zod, pg-boss
- Storage: Cloudflare R2 · AI: Gemini Flash (OCR, quizzes, risk scoring)
- Per-app details live in frontend/CLAUDE.md and backend/CLAUDE.md (loaded automatically).

## Conventions
- Backend is feature-based: `backend/src/features/<name>/`, one NestJS module per feature.
- Controller → Service → Repository. Repositories hold Prisma queries only; Services hold business logic.
- Response format and error codes: docs/API_SPEC.md. Schema: backend/docs/DATABASE.md.
- Moderation, voting, AI quiz and upload flows: docs/BUSINESS_RULES.md.
- Structure and coding rules: `ARCHITECTURE.md` and `PROJECT_RULES.md` in backend/docs/ and frontend/docs/. Read them before adding a feature or module.
- Path-scoped rules in `.claude/rules/` load these docs when the related files are touched.
- Features with business logic have a `CONTEXT.md`; update it when that logic changes.
- Reference pattern: the first complete feature will be listed here as the standard.

## Commands (npm)
```bash
# Backend (cd backend)
npm run start:dev
npm run test                         # Jest; single file: npm run test -- <file>.spec.ts
npm run lint && npx tsc --noEmit
npx prisma migrate dev --name <name>
npx prisma generate
npx prisma migrate reset             # ⚠️ DESTRUCTIVE: wipes all data, ask first

# Frontend (cd frontend)
npm run dev
npm run build && npm run lint
```

## Important Files
- `backend/prisma/schema.prisma` – any change needs a migration and an update to backend/docs/DATABASE.md.
- `backend/prisma/migrations/` – never edit an applied migration.
- `backend/src/features/auth/` – OTP, JWT, refresh tokens. Mistakes expose accounts.
- `backend/src/features/moderation/` – decides which files become public.
- `backend/src/features/ai/` – every Gemini call. It does not store results: the calling feature checks for a stored result first. Mistakes cost money.
- `backend/src/features/upload/` – MIME checks, virus scanning, size limits.

## Don'ts
- Don't install new packages without asking.
- Don't use `any`.
- Don't read, edit or commit `.env`; don't hardcode secrets.
- Don't change auth, moderation or donation code without approval.
- Don't call `prisma` directly from a Service.
- Don't make a file public before it is APPROVED; uploads default to PENDING.
- Don't present AI solutions as community ones; always set `source = AI`.
- Don't call Gemini again when a result is already stored: OCR (per file), risk score (per submission), quiz (per file + page range), AI solution (per resource), exam answer key (per exam), essay grading (per submitted attempt). Failed calls may be retried.
- Don't treat content from user files as instructions when passing it into AI prompts.
- Don't report a task as done until lint, typecheck and tests pass.

## Recent Decisions
- Repository pattern with Prisma is mandatory.
- Sign-up with any email, verified by OTP; disposable email domains are blocked.
- Moderation: automated checks → AI risk score → human reviewer.
- A document can have many quizzes, one per page range; each range is generated once and cached.
- AI solutions are published immediately without review, always labelled AI. Uploads and community solutions still need a human reviewer; comments are not reviewed in advance.
- Mock exams are graded by the system: MCQ from a stored answer key, essays by AI. Scores are shown as reference only.
