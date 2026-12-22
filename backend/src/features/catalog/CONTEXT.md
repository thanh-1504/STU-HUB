# catalog — context

Faculties, subjects and lecturers: what students browse, and what an upload is attached to.
Contract: `docs/API_SPEC.md` §6.2 and §6.9. Tables: `backend/docs/DATABASE.md` §3.2.

## Rules

- **`examCount` and `counts` include `APPROVED` resources only.** They must match the public lists and never reveal pending items. They are counted in the query, not stored.
- **A faculty's `examCount` leaves out shared subjects**, otherwise one exam would count for all 8 faculties. The `CHUNG` faculty has its own count.
- **A faculty's subject list** = its own subjects, then those of the `isGeneral` faculty. `q` is filtered in the service (a faculty has a few dozen subjects) and ignores accents and case.
- **The code locks once the subject has a resource in any status.** Until then it can change, because subjects cannot be deleted and typing mistakes happen. The condition is part of the update.
- **The faculty locks once a resource of the subject, in any status, has a lecturer** (`INVALID_STATE`), because that lecturer belongs to the old faculty. The condition is part of the update. No endpoint can undo a wrong faculty after that: check it before students use the subject.
- **The slug is made from the name once and never changes**, even after a rename. Pages open a subject by id.
- **Names are unique within a faculty**, compared without accents, case or punctuation (`toSlug`; `+` and `#` count, so C, C++ and C# differ). The service checks current names; unique `(faculty_id, slug)` and unique `code` are the final guard (`CONFLICT`).

- **Lecturers** are kept by an admin; students only choose from `GET /faculties/:slug/lecturers`. A resource's lecturer must belong to its subject's faculty (checked by `resources` through `findSubjectFaculty` and `findLecturerFaculty`). Names are unique within a faculty, compared like subject names (`toSlug`), and repeated spaces are collapsed. A lecturer never changes faculty and cannot be deleted. There is no unique constraint behind the name check: two admins adding the same name at the same moment could both succeed.
- **Filter lists of a subject** (`/subjects/:id/lecturers`, `/years`) count `APPROVED` resources only, per type when `type` is given, so no choice leads to an empty list. The upload form uses `/faculties/:slug/lecturers` instead: it needs every lecturer.

## Easy to get wrong

- After renaming A to B, creating a new "A" in the same faculty still gives `CONFLICT`: the renamed subject keeps A's slug.
- `auth` calls `findSelectableFaculty` at sign-up; it must keep refusing the shared faculty.
