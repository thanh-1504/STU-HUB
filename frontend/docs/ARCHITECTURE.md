# Frontend Architecture — STU HUB

> How the frontend is put together and why. Coding rules: `PROJECT_RULES.md`.
> Shared with the backend: `docs/API_SPEC.md` and `docs/BUSINESS_RULES.md` at the repo root. The database is not a reference for frontend code; only the API is.

## 1. Overview

```mermaid
graph TB
    subgraph App[React app]
        Router[React Router] --> Layouts --> Pages[Feature pages]
        Pages --> Hooks[Feature hooks]
        Hooks --> Query[TanStack Query<br/>server data]
        Pages --> URL[URL<br/>filters, page number]
        Store[Zustand<br/>access token, user]
        Query --> Services[Feature services] --> Axios[apiClient]
        Axios --> Store
    end
    Axios -->|JSON| API[NestJS API]
    Pages -->|files, presigned URL| R2[(Cloudflare R2)]
```

| Library | Why |
|---|---|
| React 19 + Vite, TypeScript strict | Base |
| React Router | Nested layouts, route guards |
| TanStack Query | Cache, polling for `202`, refetch |
| Zustand | One small store that `apiClient` can read outside React |
| Axios | Interceptors, and upload progress |
| React Hook Form + Yup | Forms with many fields |
| react-markdown + rehype-sanitize | Safe rendering of user and AI content |

## 2. Folder structure

```
src/
├── main.tsx
├── App.tsx                  # providers
├── config/                  # typed VITE_* values
├── routes/
│   ├── index.tsx            # createBrowserRouter
│   ├── routes.ts            # ROUTES constants
│   ├── ProtectedRoute.tsx   # signed in
│   └── RoleRoute.tsx        # moderator / admin
├── layouts/                 # MainLayout, AuthLayout, ManageLayout (mod + admin)
├── shared/
│   ├── components/
│   │   ├── ui/              # Button, Input, Dialog, Pagination
│   │   ├── feedback/        # Toast, Skeleton, EmptyState, ErrorState
│   │   └── content/         # Markdown, AiLabel, AuthorName
│   ├── hooks/               # useDebounce, usePageParam
│   ├── lib/                 # apiClient, refresh, r2Upload, queryClient
│   ├── types/               # ApiError, Paginated
│   └── utils/               # formatDate, formatVnd, formatScore
└── features/
```

| Feature | Owns |
|---|---|
| `auth` | OTP sign-in, session store, sign-out (this device / all devices) |
| `account` | Profile, my uploads, my solutions, progress, account deletion |
| `catalog` | Home, faculties, subjects, filter data |
| `resources` | Lists, search, detail, preview, download, rating |
| `upload` | Upload form, file queue, progress; used by `resources` and `solutions` |
| `solutions` | Solutions, images, votes, AI solution |
| `comments` | Threads |
| `quizzes` | Scope picker, waiting screen, quiz, result |
| `mock-exams` | Timer, answer sheet, result |
| `reports` | Report dialog |
| `moderation` | Queue, review screen, reports, answer-key editor |
| `admin` | Users, catalog, donations, costs |
| `transparency` | Public donations and costs |

## 3. Feature anatomy

```
features/quizzes/
├── components/       # ScopePicker.tsx, QuestionCard.tsx, QuizResult.tsx
├── hooks/            # useQuiz.ts, useCreateQuiz.ts, useSubmitQuiz.ts
├── services/         # quiz.service.ts: the only place that knows the URLs
├── pages/            # QuizPage.tsx
├── types/            # quiz.types.ts
├── tests/
└── index.ts          # public API: what other features and routes may import
```

Create a subfolder only when it has a file. `stores/` exists only in `auth`.

**Imports:** `features` → `shared`. Features import each other only through `index.ts`, and never in a loop. `shared` never imports from `features`; `apiClient` gets the token through functions that `auth` registers at startup.

## 4. Data flow

```
Component → hook (TanStack Query) → service → apiClient → API
```

```mermaid
sequenceDiagram
    participant U as Student
    participant P as QuizPage
    participant H as useCreateQuiz / useQuiz
    participant API as Backend

    U->>P: picks pages 20–45
    P->>H: mutate({ fileId, pageFrom, pageTo })
    H->>API: POST /resources/:id/quizzes
    alt already generated
        API-->>H: 200 READY
    else new
        API-->>H: 202 GENERATING
        loop until READY or FAILED
            H->>API: GET /quizzes/:id
        end
    end
    H-->>P: questions
    P-->>U: quiz
```

## 5. State

| State | Where | Example |
|---|---|---|
| Server data | TanStack Query | Resources, solutions, quizzes |
| Session | Zustand, **memory only** | `accessToken`, `user`, `status` |
| Filters, search, page number | URL | `?type=EXAM&year=2024&page=2` |
| Form | React Hook Form | Upload form, solution editor |
| Local UI | `useState` | Dialog open |
| Mock exam answers in progress | Local state, saved to the server as the student works | Selected options |

Never copy API data into Zustand or `useState`.

## 6. Session

- `status` is `loading`, `guest` or `signedIn`. On load, the app calls `POST /auth/refresh` once. Guards show a loading screen while `loading`; redirecting earlier would throw signed-in users out on every reload.
- **Refresh** happens in one place (`shared/lib/refresh.ts`): requests of the same tab share one pending refresh, and tabs take turns through `navigator.locks`.
- Each request is retried at most once. `/auth/*` calls never trigger a refresh.
- Sign-out clears the store **and** the query cache, so the next person on a shared computer sees nothing.

## 7. Routes

| Path | Access |
|---|---|
| `/`, `/faculties/:slug`, `/subjects/:id`, `/resources/:id`, `/search`, `/transparency` | Everyone |
| `/sign-in` | Guests |
| `/upload`, `/quizzes/:id`, `/mock-exams/:id`, `/me/*` | Signed in |
| `/mod/*` | `MODERATOR`, `ADMIN` |
| `/admin/*` | `ADMIN` |

- Sign-in returns the user to the page they came from. Accept only paths inside the app as the return address.
- Load `/mod`, `/admin` and the PDF preview lazily; most students never need them.
- Guards are for convenience. The backend is what protects data.

## 8. Uploads

```
1. POST /uploads                  → one URL per file
2. PUT each file to its R2 URL    → own progress bar, retry one file alone
3. POST /resources                → { metadata, files: [{ uploadId, originalName }] }
```

- `PUT` uses a separate Axios instance without token, cookies or interceptors (`shared/lib/r2Upload.ts`).
- Send at most 3 files at a time.
- Links last 15 minutes. If one has expired, ask for a new one for that file only.
- Submit stays disabled until every file is done. Warn before leaving the page during an upload.

## 9. Waiting for background work

| Waiting for | Poll | Stop at |
|---|---|---|
| Quiz | `GET /quizzes/:id` | `READY`, `FAILED` |
| AI solution | `GET /solutions/:id` | `APPROVED`, or `NOT_FOUND` = failed |
| Exam being prepared | repeat `POST /resources/:id/mock-exams` | `201` |
| Essay grading | `GET /mock-exams/:id` | `GRADED`, `FAILED` |

Start at 3 seconds and slow down to 10. Tell the student they can leave and come back. On failure, offer a retry button.
