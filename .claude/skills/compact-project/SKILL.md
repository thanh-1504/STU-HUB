---
name: compact-project
description: Prepare a /compact that keeps the project docs, architecture, database schema, project rules and the work in progress. Prints one ready-to-paste /compact line. Use when the user types /compact-project or asks to compact the conversation while keeping the project knowledge.
---

# Prepare a compact that keeps the project knowledge

The developer's request, in their words:
"/compact Ưu tiên ghi nhớ các file .md (CLAUDE.md, PROGRESS.md, API_SPEC.md, BUSINESS_RULES.md, DATABASE.md, ARCHITECTURE.md, PROJECT_RULES.md, DESIGN.md), kiến trúc backend và frontend, schema database, rule dự án"

`/compact` is a built-in command that only the developer can type. This skill cannot run it: never say that the conversation was compacted. It writes the line to paste.

## Steps

1. Collect the state of the work from this conversation. Check with `git status --short` only if unsure. Do not read the docs again: that fills the context that is about to be compacted.
   - the task in progress, what is done and the next step;
   - the plan file, if there is one, and whether the developer approved it;
   - decisions and limits the developer set in this conversation;
   - questions that still wait for the developer, and findings not fixed yet.
2. If something important is not in `docs/PROGRESS.md` yet, say so in one sentence and suggest `/update-progress` first. Do not edit the file here.
3. Reply in Vietnamese with one code block that holds a single line, so it can be copied whole. Start with the fixed part, word for word, then add the state from step 1 in 2 to 5 short sentences:

   ```
   /compact Ưu tiên ghi nhớ các file .md (CLAUDE.md, PROGRESS.md, API_SPEC.md, BUSINESS_RULES.md, DATABASE.md, ARCHITECTURE.md, PROJECT_RULES.md, DESIGN.md), kiến trúc backend và frontend, schema database, rule dự án. <Đang làm gì, đã xong gì, bước tiếp theo, quyết định và việc đang chờ>
   ```

4. After the block, say in one sentence what to type once the compact is done to continue, for example "làm tiếp 4D".

## Rules

- Write only what happened. Never write that the developer approved something they did not approve: after a compact that line is read as their own words.
- No secrets, tokens, passwords, email addresses or `.env` values in the line.
- If the developer added text after `/compact-project`, include it in the line.

## Where the docs are

- Root: `CLAUDE.md`; `docs/`: `PROGRESS.md`, `API_SPEC.md`, `BUSINESS_RULES.md`
- Backend: `backend/CLAUDE.md`; `backend/docs/`: `DATABASE.md`, `ARCHITECTURE.md`, `PROJECT_RULES.md`
- Frontend: `frontend/CLAUDE.md`; `frontend/docs/`: `ARCHITECTURE.md`, `PROJECT_RULES.md`, `DESIGN.md`

After a compact, read the file again before relying on a detail of it. The summary is only a reminder.
