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
