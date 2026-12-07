# CMS Content Import Studio

A Webflow CMS Content Import Studio that lets content teams upload a UTF-8 CSV, map columns to CMS fields, review a dry-run diff preview (`Create`, `Update`, `Unchanged`, `Conflict`), and commit staged drafts (`isDraft: true`) without altering published live content.

- **Live App (Render):** [https://cms-content-import-studio.onrender.com/cms-content-import-studio](https://cms-content-import-studio.onrender.com/cms-content-import-studio)
- **Full User Guide & Demo CSVs:** [docs/user-guide.md](docs/user-guide.md)
- **Architecture & Approach:** [docs/task-analysis-and-approach.md](docs/task-analysis-and-approach.md)

## Features
- **Webflow OAuth 2.0 & API Token Auth**: Connect with 1-click Webflow OAuth or paste a Webflow Site/Workspace API token into an AES-256-GCM encrypted `HttpOnly` cookie session, switch sites in the top bar, and disconnect anytime.
- **Strict UTF-8 CSV Parser**: Handles UTF-8 BOM, quoted commas, escaped quotes (`""`), and multiline cells; enforces 2 MB / 1,000 data-row limits and rejects blank/duplicate headers or inconsistent row lengths.
- **Dry-Run Preview & Conflict Detection**: Classifies every row (`Create`, `Update`, `Unchanged`, `Conflict`) with `before → after` diffs, category reference resolution, and progressive 25-row infinite scroll.
- **Staged Drafts Only (`isDraft: true`)**: Writes only to Webflow staged endpoints, checks for CMS drift and stale/expired plans before committing, honors `Retry-After`, and reconciles uncertain writes.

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

## Running Tests

```bash
npm test
```
