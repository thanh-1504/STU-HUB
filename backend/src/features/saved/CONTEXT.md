# saved — context

Resources a student keeps for later. Contract: `docs/API_SPEC.md` §6.3. Table: `SavedResource` (`backend/docs/DATABASE.md` §3.3).

- **Saving** needs an `APPROVED` resource and is repeatable. At most 500 (`MAX_SAVED`), then `INVALID_STATE`. An advisory lock per user keeps parallel saves within the limit.
- **Hidden resources** keep their row but appear in no list and don't count towards the limit: the student cannot see them to remove them. `DELETE` still works for them.
- `GET /me/saved/ids` exists because public routes don't know the caller, so cards cannot carry a `saved` field.
- Cards come from `PublicResourcesService.listCards`, which holds the `APPROVED` rule.
- What someone saved is private: never show it, or who saved a resource, to others.
