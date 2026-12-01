# CMS Content Import Studio

A Webflow CMS Content Import Studio that lets content teams upload a UTF-8 CSV, map columns to CMS fields, review a dry-run diff preview (`Create`, `Update`, `Unchanged`, `Conflict`), and commit staged drafts (`isDraft: true`) without altering published live content.

## Quick Start (Sandbox Portfolio Demo)

```bash
npm start
```

Open [http://localhost:3000/cms-content-import-studio](http://localhost:3000/cms-content-import-studio).

In **Sandbox Demo Mode**, the studio starts pre-seeded with:
- **Resource Categories**: `Guides` (`guides`), `Release Notes` (`release-notes`)
- **Resources**: `Getting Started` (`getting-started`, published live with summary `"Original onboarding checklist."`)

Use the **Load 5-Row Sample (With Conflicts)** and **Load 4-Row Corrected Sample** buttons in Step 1 (or upload files from `fixtures/`) to walk through the Section 4 demo flow, then click **Inspect CMS State** in the top bar to verify staged vs. live CMS records.

## Connecting to a Live Webflow Sandbox Site

Set server-side environment variables before starting:

```bash
WEBFLOW_API_TOKEN=your_webflow_v2_token \
WEBFLOW_SITE_ID=your_site_id \
ALLOWED_COLLECTION_IDS=your_resources_collection_id \
WEBFLOW_LOCALE_ID=your_primary_locale_id \
npm start
```

## Running Tests

```bash
npm test
```
