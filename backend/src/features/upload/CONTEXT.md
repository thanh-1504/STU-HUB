# upload — context

Presigned links and file checks. Owns no table. Used by `resources` and `solutions`.
Contract: `docs/API_SPEC.md` §6.3 (`POST /uploads`) and §7. Rules: `docs/BUSINESS_RULES.md` §3.

## Flow

0. `purpose` picks the limits and types in `UPLOAD_RULES`: `RESOURCE` or `SOLUTION_IMAGE`. The submitting endpoint checks them again, so a link signed for one purpose cannot be used to get round the limits of the other.
1. `POST /uploads` checks count, declared type and size, then signs one PUT link per file for `staging/{userId}/{uploadId}`, valid 15 minutes. Type and size are part of the signature.
2. The browser PUTs the files to R2. Nothing is stored in the database.
3. `acceptFiles` or `acceptSolutionImages` (called by the feature that submits) copies each staging object to its final key, then checks **the copy**: real size, real type from the content (`file-type`), extension of the original name, `sha256`.

## Rules

- **Check the copy, never the staging object.** While its link works, the uploader can overwrite the staging object after a check.
- **The staging key is built from the caller's id.** An `uploadId` from another user points to a key that does not exist for the caller: `UPLOAD_NOT_FOUND`.
- **A staging object that disappears between the size check and the copy** is `UPLOAD_NOT_FOUND`: a double submit, where the first request already cleared staging. `StorageService.copy` answers `false` only for `NoSuchKey`; a missing bucket stays `STORAGE_ERROR`.
- **All or nothing.** When one file fails, no other file starts; the running ones finish, every copy of the submission is deleted and that error is returned. The staging objects stay, so the student can submit again.
- **Never hold a file in memory.** Type detection and hashing read streams; hashing stops as soon as the size passes the limit.
- At most 3 files are handled at a time (`PARALLEL_FILES`).
- **Reading a copy:** a stream that fails is R2's fault (`STORAGE_ERROR`); a file `file-type` cannot parse is the file's fault (`INVALID_FILE_TYPE`), never `500`.
- **R2 that stops answering** is `STORAGE_ERROR`, not an endless wait: timeouts in `core/storage/storage.constants.ts` (5 s to connect, 30 s for an answer, 30 s of silence during a download). The SDK tries a request 3 times, so one call can take about 90 s. A slow download that keeps sending is not cut.
- **Detection gets the size of the copy** (`strtok3`). Without it `file-type` gives up after a ZIP entry over 1 MB and reports a DOCX or PPTX as plain ZIP.
- **A `.zip` detected as JAR or APK is accepted** and stored as `application/zip`: labs may hold `META-INF/MANIFEST.MF` or `classes.dex`. The extensions `.jar` and `.apk` stay refused.
- **File names** refuse control characters, invisible format characters (`\p{Cf}`, e.g. U+202E, which flips the text direction and can disguise `fdp.exe` as `exe.pdf`), `/` and `\`.
- `discard` and `removeStaging` never throw: R2 leftovers are logged with a context and cleaned by the R2 lifecycle rule (staging) or by the daily orphan jobs (`resources/`, `solutions/`).

- **Solution images have no name:** the content alone gives the type, and their keys have no extension.
- **`OrphanCleanerService`** holds the clean-up and its safety stop for both prefixes; the feature that owns the rows says which keys it knows.
- **Virus scan:** `scanFile` streams a stored file to ClamAV (`core/antivirus`). Only the exact answer `stream: OK` counts as clean; an error, a timeout or a cut connection throws, and the file stays `PENDING`. A failing R2 stream is `STORAGE_ERROR`.

## Checked with real R2 (2026-12-22)

- R2 answers `403` when the PUT has another `Content-Type` or another size than the link was signed for. The checks on the copy stay: they also cover the real type.
- `DeleteObjects` works, although the SDK always adds a CRC32 checksum to it. Run `npm run r2:check` again after updating `@aws-sdk/*`: a refused delete is only logged, so files would stay in the bucket unnoticed.
- From a development machine, submitting one 50 MB file took 19 to 24 s: the server reads the copy twice (type, then `sha256`). A 50 MB PUT took 3 to 6 s but was sometimes cut by the network, so the upload screen must let the student retry one file.

## Easy to get wrong

- `file-type` and `strtok3` are ESM-only: `await import(...)`. Plain Jest cannot load them; detection is tested in `test/resources.e2e-spec.ts`.
- A test stream must be a byte stream (`Readable.from(chunks, { objectMode: false })`); in object mode `file-type` detects nothing.
- Windows declares ZIP files as `application/x-zip-compressed`; both declarations are accepted, the stored type is `application/zip`.
- **Known limit:** a DOCX or PPTX written in streaming mode (sizes after the data) with more than 1 MB before `[Content_Types].xml` is still refused as `INVALID_FILE_TYPE`; `file-type` caps that scan.
- ClamAV's `StreamMaxLength` (25M by default) must be at least 60M, otherwise every larger file fails its scan and can never be approved.
- Without R2 variables (allowed outside production) every storage call answers `STORAGE_ERROR`.
