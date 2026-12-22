# comments — context

Comments on public resources and on their solutions.
Contract: `docs/API_SPEC.md` §6.4. Rules: `docs/BUSINESS_RULES.md` §9. Table: `backend/docs/DATABASE.md` §3.4.

## Rules

- **Visible at once, plain text.** Comments are not reviewed in advance, so there is no Markdown to hide a link in.
- **A place is a resource, or one of its solutions.** The list of a resource leaves out the comments on its solutions. `solutionId` must be a public solution of that resource (`NOT_FOUND`).
- **Two levels.** `parentId` must be a first-level comment in the same place (`VALIDATION_FAILED`). To answer a reply, the UI sends the id of the first comment.
- **A reply locks its parent**, then checks that it is not deleted and has fewer than 100 replies (`INVALID_STATE`). Deleted replies count, because the list returns them too. The cap exists because all replies come in one response.
- **Deleting only sets `deletedAt`.** The body stays in the row as evidence for reports (5D), and `toCommentResponse` is the only way out: it replaces body and author by null.
- **Comments go with their solution** (developer's decision, 2026-12-22). A hard delete of the solution cascades to them, reports on them included (5D); a `REMOVED` solution only hides them. So the evidence can disappear: an author may edit an approved solution and then delete it for good.
- The author and staff may delete, also on a hidden resource. Deleting twice answers `200`.

## Easy to get wrong

- `author.id` is public here, unlike on other public routes (developer's decision, 2026-12-22): the list doesn't know the caller, and the UI must know which comments are theirs.
- The row does not say who deleted a comment; only the log does.
- A null `author` does not prove that a comment was deleted (the foreign key is `SetNull`): look at `isDeleted`. Account deletion (phase 7) clears `body` and sets `deletedAt` (`DATABASE.md` §5).
