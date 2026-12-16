# Frontend — React 19 + Vite + Tailwind v4

Read before adding or restructuring code:
- `frontend/docs/ARCHITECTURE.md` – folders, state, session, routes, uploads, polling
- `frontend/docs/PROJECT_RULES.md` – naming, code patterns, components, tests
- `docs/API_SPEC.md`, `docs/BUSINESS_RULES.md` – contract and product rules, shared with the backend

## In short
- Component → hook (TanStack Query) → service → `apiClient`. Components never call the API.
- Features import each other only through `index.ts`.
- Server data stays in the query cache, filters in the URL, the session in Zustand (memory only).

## Must not be missed
- AI solutions always show an AI label and a "có thể sai" warning. Detect them by `source === 'AI'`, never by a missing author.
- A community item without an author shows "Người dùng đã xóa".
- Mock exam results always say "Điểm tham khảo" and show where each answer came from. The timer follows the server's `remainingSec`.
- **All Markdown is sanitized**, from users and from AI. No `rehype-raw`, no `dangerouslySetInnerHTML`.
- **The access token never leaves memory** and is never sent to R2.
- Guests can preview PDF and images; downloading sends them to sign-in and back.
- Hiding a button is not security; the backend checks permissions.

## UI
- All user-facing text is in Vietnamese. Code, names and comments are in English.
- Design mobile first, starting at 360px. Use real `<button>`, `<a>` and `<label>`; everything must work with the keyboard.
- Dates in `Asia/Ho_Chi_Minh`, money as integer VND (`100.000 ₫`), exam scores from hundredths (`750` → `7,5`).
- Tailwind v4 is configured in CSS: theme tokens in `@theme`, no `tailwind.config.js`.
- Only `VITE_` variables reach the browser, and everything there is public. Never put a secret in one.

## Approved libraries
Ask before adding anything else: React Router, TanStack Query, Zustand, Axios, React Hook Form + Yup (`@hookform/resolvers`), react-markdown + rehype-sanitize, Vitest + React Testing Library.

Checks: `npm run build && npm run lint`, plus the tests once the project is set up.
