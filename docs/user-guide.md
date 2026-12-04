# CMS Content Import Studio — User & Testing Guide

**Live App:** [https://cms-content-import-studio.onrender.com/cms-content-import-studio](https://cms-content-import-studio.onrender.com/cms-content-import-studio)

---

## 1. Connecting Your Webflow Account

When you open the studio, it starts **Disconnected** (red badge) with no pre-selected account or collections.

### Option A: Connect Webflow (OAuth 2.0)
1. Click **Connect Webflow**.
2. Approve access on Webflow's **Authorize App** screen (`cms:read`, `cms:write`, `sites:read`).
3. You are redirected back with your sites and CMS collections loaded.
*(Note: Direct OAuth login is scoped to the app's workspace until Webflow Marketplace review is approved.)*

### Option B: Use API Token (Works for Any Webflow Account)
1. In your Webflow site, go to **Site Settings → Apps & Integrations → API Access → Generate API token**.
2. Enable **`CMS` (Read & Write)** and **`Sites` (Read)**, then copy the token.
3. In the studio, click **Use API Token**, paste the token, and click **Connect**.
4. Your token is validated on the server and stored in an **AES-256-GCM encrypted `HttpOnly` session cookie** (never in `localStorage`).

### Switching Sites or Disconnecting
- Use the **Site selector** in the top bar to switch between sites on your account.
- Click **Disconnect** at any time to clear your session cookie.

---

## 2. Step-by-Step Import Workflow

### Step 1: Upload a CSV
- Choose your **Target collection** from the dropdown (automatically populated from your connected Webflow site).
- Drag and drop a `.csv` file or click **Browse CSV file**.
- **CSV Requirements**:
  - UTF-8 encoding (UTF-8 BOM is automatically stripped).
  - Maximum **2 MB** and **1,000 data rows**.
  - Supports quoted commas (`"Hello, world"`), escaped quotes (`""`), and multiline cells inside quotes.
  - Rejects blank headers, duplicate headers, inconsistent column counts per row, and unclosed quotes.

### Step 2: Map Fields
- The studio auto-suggests mappings from recognized headers (e.g., `Title` → `Name`, `URL Slug` → `Slug`, `Description` → `Summary`, `Category Slug` → `Category`).
- Confirm, change, or set columns to **Ignore / Do not map**.
- **Rules**:
  - One CSV source column per CMS field.
  - Required CMS fields (`Name`, `Slug`, and `Category` for Resources) must be mapped.
- Review the **CSV sample (first 5 rows)** table, then click **Generate preview**.

### Step 3: Review Import Preview
Every row is classified on the server before any write happens:

| Classification | Meaning |
| :--- | :--- |
| **Create** | Slug is valid (lowercase hyphenated `a-z`, `0-9`, `-`), unused across staged and live items, and all references resolve. |
| **Update** | Slug matches one existing item. Shows `before → after` field diffs. Blank optional fields (like `Summary`) preserve the existing staged value. |
| **Unchanged** | All mapped values already match the staged item. |
| **Conflict** | Blocks the entire batch until resolved. Flags duplicate input slugs, missing/ambiguous references, invalid/reserved slugs, archived targets, or live items with pending staged changes that would be overwritten. |

- Click any of the **4 stat cards** (`Create`, `Update`, `Unchanged`, `Conflict`) to filter the list, or **Show all** to clear the filter.
- Large batches load progressively in **25-record chunks** as you scroll inside the list (or via **Load more**).
- **Import drafts** is disabled whenever `Conflict > 0` or when every row is `Unchanged`.

### Step 4: Import Drafts & Review Results
- Click **Import drafts** to write all `Create` and `Update` rows to Webflow's staged CMS endpoints with **`isDraft: true`**.
- **Live published content is never modified**—editors review and publish drafts inside Webflow CMS.
- **Recovery States**:
  - **Preview expired / Collection changed**: If CMS items changed externally or the server restarted after idle, click **Regenerate preview** to refresh against live CMS data.
  - **Partial completion**: If any row fails mid-batch, click **Review remaining rows** to re-preview only the unconfirmed rows.

---

## 3. Demo CSVs for Testing

### Prerequisites on a Fresh Webflow Site
1. Create a **Resource Categories** collection (`Name`, `Slug`) and publish two items:
   - `Guides` (slug: `guides`)
   - `Release Notes` (slug: `release-notes`)
2. Create a **Resources** collection (`Name`, `Slug`, `Summary` Plain Text, `Category` Reference to `Resource Categories`), and publish one seed item:
   - `Getting Started` (slug: `getting-started`, Summary: `Original onboarding checklist.`, Category: `Guides`)

---

### CSV 1: Conflict Detection (`fixtures/sample-resources-conflicts.csv`)
Expected preview: **1 Create, 1 Update, 0 Unchanged, 3 Conflicts** (**Import drafts** disabled).

```csv
Title,URL Slug,Description,Category Slug
Getting Started,getting-started,Updated onboarding checklist.,guides
API Quickstart,api-quickstart,Make your first API request.,guides
Release Checklist,release-checklist,Steps to run before release.,release-notes
Release Checklist Copy,RELEASE-CHECKLIST,Duplicate slug example.,release-notes
Migration Notes,migration-notes,Move existing content safely.,migration
```

---

### CSV 2: Corrected Import (`fixtures/sample-resources-corrected.csv`)
Expected preview: **3 Creates, 1 Update, 0 Conflicts** → commits 3 new drafts + 1 staged update while live `Getting Started` keeps `"Original onboarding checklist."`.

```csv
Title,URL Slug,Description,Category Slug
Getting Started,getting-started,Updated onboarding checklist.,guides
API Quickstart,api-quickstart,Make your first API request.,guides
Release Checklist,release-checklist,Steps to run before release.,release-notes
Migration Notes,migration-notes,Move existing content safely.,guides
```

*(Re-uploading this same CSV immediately after importing will show **4 Unchanged** and disable **Import drafts**.)*

---

### CSV 3: Round 2 Updates + Formatting Edge Cases (`fixtures/sample-resources-round2.csv`)
Expected preview after CSV 2: **2 Creates, 1 Update, 1 Unchanged** (tests quoted commas).

```csv
Title,URL Slug,Description,Category Slug
Getting Started,getting-started,Updated onboarding checklist.,guides
API Quickstart,api-quickstart,Make your first authenticated API v2 request.,guides
Webhook Setup,webhook-setup,"Receive real-time CMS events, including retries.",guides
Release 2.1 Notes,release-2-1-notes,Added batch validation and draft-only imports.,release-notes
```

---

### CSV 4: Multiline Cell & Blank Optional Summary Test
Tests multiline quoted cells and confirms a blank `Description` preserves the existing staged `Summary` on update:

```csv
Title,URL Slug,Description,Category Slug
API Quickstart,api-quickstart,,guides
Multiline Guide,multiline-guide,"Line one of the summary.
Line two with ""escaped quotes"".",guides
```

---

### CSV 5: Invalid File Test (Should Reject on Upload)
Save this to verify the **`CSV could not be read`** error banner (unclosed quote on row 2):

```csv
Title,URL Slug,Description,Category Slug
Valid Item,valid-item,Looks good.,guides
Broken Item,broken-item,"Unclosed quote here,guides
```
