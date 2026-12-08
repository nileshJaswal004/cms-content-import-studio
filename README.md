# CMS Content Import Studio

A Webflow CMS Content Import Studio that lets content teams upload a UTF-8 CSV, map columns (or create missing CMS fields directly), review a dry-run diff preview (`Create`, `Update`, `Unchanged`, `Conflict`), and commit staged drafts (`isDraft: true`) without altering published live content.

- **Live App (Railway):** [https://cms-content-import-studio-production-b3fe1f12.up.railway.app/cms-content-import-studio](https://cms-content-import-studio-production-b3fe1f12.up.railway.app/cms-content-import-studio)
- **Full User Guide & Demo CSVs:** [docs/user-guide.md](docs/user-guide.md)
- **Architecture & Approach:** [docs/task-analysis-and-approach.md](docs/task-analysis-and-approach.md)

## Features
- **Webflow OAuth 2.0 & API Token Auth**: Connect with 1-click Webflow OAuth or paste a Webflow Site/Workspace API token into an AES-256-GCM encrypted `HttpOnly` cookie session, switch authorized sites and locales in the top bar, and disconnect anytime.
- **Strict UTF-8 CSV Parser**: Handles UTF-8 BOM, quoted commas, escaped quotes (`""`), and multiline cells; enforces configurable **10 MB / 1,000 data-row** defaults (`MAX_CSV_MB` / `MAX_CSV_ROWS`) and rejects blank/duplicate headers or inconsistent row lengths.
- **Smart Column Mapping & Field Creation**: Auto-suggests column mappings, persists mappings per collection, downloads starter CSV templates, exports existing collections, and lets you **create new Webflow CMS fields** directly from unmapped CSV columns with auto-detected types.
- **Dry-Run Preview & Conflict Detection**: Classifies every row (`Create`, `Update`, `Unchanged`, `Conflict`) with `before → after` diffs, `Reference` & `MultiReference` slug resolution, an optional toggle to leave missing optional references empty, and progressive 25-row infinite scroll.
- **Staged Drafts Only (`isDraft: true`)**: Writes only to Webflow staged endpoints, checks for CMS drift and stale/expired plans before committing, streams live SSE progress, honors `429 Retry-After`, halts fast on Webflow CMS plan item limits, reconciles uncertain writes, and keeps persistent import history (`JOBS_STORE_PATH`).

## Demo CSVs
Ready-to-use fixtures are in `fixtures/` (see [docs/user-guide.md](docs/user-guide.md) for expected results and edge-case CSVs):
- `fixtures/sample-resources-conflicts.csv` — 1 Create, 1 Update, 3 Conflicts
- `fixtures/sample-resources-corrected.csv` — 3 Creates, 1 Update, 0 Conflicts
- `fixtures/sample-resources-round2.csv` — 2 Creates, 1 Update, 1 Unchanged
- `fixtures/sample-resources-bulk-40.csv` — 40-row bulk import fixture (within 50-item Starter limit)
- `fixtures/sample-conflicts-all-cases.csv` — 6-row fixture covering all common conflict triggers

## When Rows Are Flagged as `Conflict`
Any conflict disables **Import drafts** for the batch until resolved:
1. **Duplicate input slug in CSV** — flags every row sharing the same normalized (trimmed, lowercased) slug.
2. **Missing or ambiguous reference** — referenced item slug not found in published non-archived items, or multiple live items share that slug.
3. **Invalid slug format** — slug is not lowercase hyphenated (`a-z`, `0-9`, `-` only).
4. **Reserved system slug** — uses `new`, `edit`, `admin`, `api`, `cms`, `index`, `preview`, or `draft`.
5. **Blank required field** — `Name`, `Slug`, or a required `Reference` is empty.
6. **Archived target** — matching CMS item is archived in Webflow.
7. **Live slug reserved by pending edit** — a published live item still holds that slug while its staged draft renamed it.
8. **Pending staged changes that would be overwritten** — a published live item already has unpublished staged edits that differ from live, and the CSV row would overwrite them.

## Local Development

```bash
npm start
```

Open [http://localhost:3000/cms-content-import-studio](http://localhost:3000/cms-content-import-studio).

Optional `.env` variables (auto-loaded on startup when present):
- `REQUIRE_CONNECT=true` — Start disconnected until authenticated via OAuth or API token.
- `WEBFLOW_CLIENT_ID`, `WEBFLOW_CLIENT_SECRET`, `SESSION_SECRET` — Enable Webflow OAuth 2.0.
- `WEBFLOW_API_TOKEN`, `WEBFLOW_SITE_ID`, `ALLOWED_COLLECTION_IDS` — Optional default Webflow connection when `REQUIRE_CONNECT` is not `true`.
- `MAX_CSV_MB`, `MAX_CSV_ROWS` — Optional CSV size/row limits (default `10` MB and `1000` rows).
- `JOBS_STORE_PATH` — Optional file path for persistent import job history.

## Running Tests

```bash
npm test
```
