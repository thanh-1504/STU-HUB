# Frontend Project Rules — STU HUB

> How we write frontend code. Structure, state and session: `ARCHITECTURE.md`. Endpoints and error codes: `docs/API_SPEC.md` at the repo root.

## 1. Naming

| Element | Convention | Example |
|---|---|---|
| Feature folders | kebab-case | `mock-exams/` |
| Components | PascalCase | `ResourceCard.tsx` |
| Pages | PascalCase + `Page` | `SubjectPage.tsx` |
| Hooks | `use` + camelCase | `useResources.ts` |
| Services | `.service.ts` | `resource.service.ts` |
| Types | `.types.ts` | `resource.types.ts` |
| Yup schemas | `.schema.ts`, next to the form | `upload.schema.ts` |
| Constants | UPPER_SNAKE_CASE | `ROUTES.RESOURCE_DETAIL` |

Types use the same names and enum values as the API.

## 2. Code patterns

### Service

```ts
// services/resource.service.ts
export const resourceService = {
  list: (params: ResourceFilters) => apiClient.getPage<Resource>('/resources', { params }),
  detail: (id: string) => apiClient.get<ResourceDetail>(`/resources/${id}`),
};
```

`apiClient` removes the envelope: it returns `data` (with `meta` for pages) and throws `ApiError` with `code`, `message` and `details`.

### Query hook

```ts
// hooks/useResources.ts
export const resourceKeys = {
  all: ['resources'] as const,
  list: (filters: ResourceFilters) => [...resourceKeys.all, 'list', filters] as const,
  detail: (id: string) => [...resourceKeys.all, 'detail', id] as const,
};

export const useResources = (filters: ResourceFilters) =>
  useQuery({
    queryKey: resourceKeys.list(filters),
    queryFn: () => resourceService.list(filters),
  });
```

Keep query keys in one object per feature. After a mutation, invalidate the keys it affects.

### Polling

```ts
export const useQuiz = (id: string) =>
  useQuery({
    queryKey: quizKeys.detail(id),
    queryFn: () => quizService.detail(id),
    refetchInterval: (query) =>
      query.state.data?.status === 'GENERATING'
        ? Math.min(3000 + query.state.dataUpdateCount * 500, 10_000)
        : false,
  });
```

### Form

```ts
// upload.schema.ts
export const uploadSchema = yup.object({
  title: yup.string().trim().required('Vui lòng nhập tiêu đề'),
  subjectId: yup.string().required('Vui lòng chọn môn học'),
  academicYear: yup.number().integer().required('Vui lòng chọn năm học'),
});
export type UploadForm = yup.InferType<typeof uploadSchema>;

// UploadForm.tsx
const { register, handleSubmit, setError, formState } = useForm({
  resolver: yupResolver(uploadSchema),
});
```

- Yup gives quick feedback; the backend (Zod) decides. Keep limits equal to `docs/BUSINESS_RULES.md`.
- On `VALIDATION_FAILED`, map `details` to fields with `setError`. Keep what the user typed after any error.

### Errors

```ts
onError: (error) => {
  if (error instanceof ApiError && error.code === 'AI_DAILY_LIMIT') return showLimitDialog(error.details);
  toast.error(getErrorMessage(error));
};
```

Switch on `code`, never on `message`. `message` is Vietnamese and can be shown as is.

### Optimistic updates

Only for votes and ratings: update the cache at once, roll back on error, then use the value the server returns. Never for uploads, submissions or moderation.

## 3. Components

- One component per file, at most about 200 lines. Split by meaning, not by line count.
- Order in a file: imports → types → component.
- Every data view handles loading (skeleton), empty, error (with retry) and content.
- Accept `ref` as a normal prop; no `forwardRef`.
- Compute derived values while rendering, not in `useEffect`.
- Move a component to `shared/` when a second feature needs it, not before.

## 4. Do and don't

| ❌ Don't | ✅ Do |
|---|---|
| Call the API in a component or `useEffect` | Service + query hook |
| Import another feature's internal file | Import from its `index.ts` |
| Keep tokens in localStorage or sessionStorage | Memory, through the session store |
| Copy server data into Zustand | Read it from the query cache |
| Write paths by hand | `ROUTES` constants |
| `import ... from 'react-router-dom'` | `import ... from 'react-router'` |
| `dangerouslySetInnerHTML` | `shared/components/content/Markdown` |
| Detect AI by a missing author | `source === 'AI'` |
| Run an exam timer from the device clock | Server `remainingSec` |
| Inline styles, one-off hex colors | Tailwind classes and theme tokens |
| Use `any` | `unknown`, then narrow it |

## 5. Tests (Vitest + React Testing Library)

Test core flows. Simple lists, static pages and plain UI components don't need tests.

| Must have tests | What to check |
|---|---|
| Token refresh | Parallel 401s refresh once; a failed refresh signs out; no endless loop |
| Upload | Limits, one failed file, retry, submit only when all files are done |
| Quiz | Waiting → ready, waiting → failed, result |
| Mock exam | Timer from the server, answers saved, automatic submit, reference-score label |
| AI label | Shown for `AI`; not shown for a deleted community author |

- Files: `tests/<Name>.test.tsx` inside the feature (or next to the file in `shared/lib`).
- Mock the service module, not Axios. The refresh test is the exception.
- Find elements by role or label, as a user would. Test what is shown, not internal state.

## 6. Git

Same branch and commit format as the backend (`backend/docs/PROJECT_RULES.md` §7). Add a screenshot for UI changes, at phone and desktop width.
