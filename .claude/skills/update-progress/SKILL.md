---
name: update-progress
description: Update docs/PROGRESS.md at the end of a working session with what was finished, the status of each part, the next steps and the important decisions with their reasons. Use when the user types /update-progress or asks to update the progress file before ending a session.
---

# Update PROGRESS.md before ending the session

The developer's request, in their words:
"Trước khi kết thúc hãy cập nhật Progress.md với những gì hoàn thành ở trong section này. Trạng thái cập nhật của từng phần, bước tiếp theo cần làm trong các section sau. Những quyết định quan trọng đã đưa ra và lí do tại sao"

## Steps

1. Read `docs/PROGRESS.md` in full. Keep its structure and its English; only the reply to the developer is in Vietnamese.
2. Go through this session's conversation and changed files (`git status`, `git diff --stat`) to collect:
   - what was finished in this session;
   - the current status of each phase and area;
   - what the next session must do, for the developer and for Claude;
   - important decisions made in this session, and why.
3. Update these parts of `docs/PROGRESS.md`:
   - **`Last updated`:** today's date.
   - **§1 Next session: start here:** the developer's open tasks as checkboxes, then what Claude does next. Remove tasks that are done.
   - **§2 Roadmap:** the status of each phase (✅ done, ⬜ next or later). Say whether finished work is committed.
   - **§3 Status by area:** every area that changed, with current counts (endpoints, tests, migrations). Add a "How phase X was verified" paragraph for each phase finished in this session: what was run and what could not be tested.
   - **§4 Open points:** add new open questions, risks and deviations from the plan. Remove the ones that are settled.
   - **§5 Work the next phases need:** add work found in this session. Remove work that is done.
   - **§6 Key decisions and why:** one row per important decision, with its reason. Name the developer's own decisions as such, with the date.
4. Write only what actually happened. A decision the developer did not make is not recorded as theirs. Don't copy rules that belong to other docs; link to them instead.
5. Don't commit. The developer manages git.
6. Reply in Vietnamese with a short summary of what changed in `PROGRESS.md`, then the changed file as a clickable markdown link: [PROGRESS.md](docs/PROGRESS.md).
