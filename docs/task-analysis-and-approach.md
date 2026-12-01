# CMS Content Import Studio — Task Analysis & Implementation Approach

## 1. Executive Summary & Goal

The **CMS Content Import Studio** is a Webflow-hosted editorial tool (`/cms-content-import-studio`) that allows content teams to bulk-import and update CMS items from a UTF-8 CSV file **safely into Webflow's staged draft state (`isDraft: true`)** without altering live published content.

Instead of blindly writing CSV rows to the CMS, the studio enforces a **two-phase Dry-Run Preview → Staged Commit** workflow:
1. Operators upload a CSV, map columns to CMS fields, and inspect a server-generated diff preview (`Create`, `Update`, `Unchanged`, `Conflict`).
2. Any batch with conflicts is blocked until fixed.
3. Clean batches are committed against a time-bounded, snapshot-verified execution plan that protects against race conditions, duplicate submissions, and partial/ambiguous network failures.

---

## 2. Task Breakdown & Requirements Analysis

### A. Architecture & Security Boundaries
- **Frontend (`/cms-content-import-studio`)**: Custom JavaScript handles file selection/drag-and-drop, column mapping UI, sample preview, classification filtering, and accessible status announcements.
- **Authenticated Server**: Keeps Webflow API credentials strictly server-side, verifies the actor's site/collection permissions on every request, enforces a collection write allowlist, and performs all authoritative parsing, validation, and Webflow Data API v2 calls.
- **Portfolio / Sandbox Mode**: Supports a public/local preview using fixture data and a simulated CMS adapter that faithfully models staged vs. live separation.

### B. CMS Model & Seed Data
- **Target Scope**: Primary locale only.
- **Collections**:
  - `Resource Categories`: `Name`, `Slug` (stable slugs used for reference resolution).
  - `Resources`: `Name` (required), `Slug` (required), `Summary` (optional plain text), `Category` (required reference to `Resource Categories`). Field API slugs must be confirmed against the live collection schema.
- **Demo Seed & Fixture Flow (Section 4)**:
  - **Seed**: Categories `Guides` (`guides`) and `Release Notes` (`release-notes`); Resource `Getting Started` (`getting-started`, published live with summary `"Original onboarding checklist."`).
  - **5-Row Conflict CSV**: Produces **1 Create, 1 Update, 3 Conflicts** (both `release-checklist` / `RELEASE-CHECKLIST` rows conflict on duplicate normalized slug; `migration-notes` conflicts on missing `migration` category).
  - **4-Row Corrected CSV**: Produces **3 Creates, 1 Update, 0 Conflicts**. After committing drafts, live `Getting Started` still serves `"Original onboarding checklist."`, and re-running the corrected CSV classifies all **4 rows as Unchanged**.

### C. Upload, Parsing & Mapping Rules
- **Strict RFC-4180 UTF-8 CSV Parsing**:
  - Must handle UTF-8 BOM, quoted commas, escaped quotes (`""`), and multiline cells.
  - Must reject invalid UTF-8, blank or duplicate headers, inconsistent row lengths, malformed quotes, and files exceeding **2 MB** or **1,000 data rows**.
  - Must preserve **1-indexed source record numbers** across validation, preview, and audit logs.
- **Mapping & Normalization**:
  - Suggest mappings from recognized headers while letting operators confirm, change, or ignore columns.
  - Enforce **one source column per mapped CMS field** and require `name`, `slug`, and `category`.
  - Trim and lowercase slugs and category references consistently before matching.

### D. Dry-Run Classification Rules
| Classification | Rule |
| :--- | :--- |
| **Create** | Valid lowercase hyphenated slug is free across **both staged and live** items, and category resolves to an existing, non-archived live category ID in the target locale. |
| **Update** | Slug identifies one eligible item; updates by Webflow item ID and preserves unmapped fields. A blank optional `summary` preserves the existing staged value on updates (and leaves empty on creates). |
| **Unchanged** | Resolved target and mapped values match the staged item. If all rows are unchanged, disable import ("nothing to import"). |
| **Conflict** | Blocks the entire batch. Must flag **all applicable reasons**: duplicate normalized slugs in CSV (flag every duplicate row), missing/ambiguous references, blank required fields, invalid slug format, reserved slugs, archived targets, live slugs reserved by pending staged slug edits, and live items with existing staged changes that the import would overwrite. |

### E. Commit, Concurrency & Resilience
- **Plan Lifecycle**: Save a server-generated plan with expiry, actor, collection, locale, schema hash, and expected item/reference snapshots. Editing the mapping or replacing the CSV invalidates the preview.
- **Concurrency & Drift Protection**:
  - Lock against duplicate submissions of the same plan.
  - Re-authorize and revalidate against current CMS data before writing; abort on drift and require a fresh preview.
  - Serialize studio jobs per `(collection, locale)` and recheck each target right before writing.
- **Throttling & Uncertain Writes**:
  - Honor `Retry-After` headers on 429 responses.
  - After a timeout or uncertain write, **reconcile by slug, item ID (if known), and reviewed values before retrying**—never assume a timed-out write failed. Halt on ambiguous results and allow a fresh preview for unresolved rows.
- **Durable Ledger & Retention**: Record per-row `operationId`, `outcome` (`completed`, `failed`, `skipped`, `uncertain`), `itemId`, and `error`. Expire uploaded CSV payloads and stored plans under retention rules.

---

## 3. Best Approach to Achieve It

### 1. Use a CMS Adapter Interface (`WebflowCmsClient` + `SandboxCmsClient`)
Define a single interface (`getCollectionSchema`, `listStagedItems`, `listLiveItems`, `getStagedItem`, `createStagedItem`, `updateStagedItem`) with two implementations:
- **`WebflowCmsClient`**: Talks to Webflow Data API v2 (`/v2/collections/.../items` and `/items/live`) with pagination and `Retry-After` backoff.
- **`SandboxCmsClient`**: An in-memory/JSON-backed adapter that maintains separate `stagedItems` and `liveItems` maps pre-seeded with the Section 4 items.

**Why this works best**: It lets the exact same planning, diffing, drift-detection, and commit logic run both in the public portfolio demo (zero external dependencies) and against a real Webflow sandbox site by swapping only the client instance.

### 2. Build a Deterministic, Server-Authoritative Two-Phase Engine
- **Phase 1 — `buildImportPlan()`**: Fetches schema, staged items, live items, and live reference items in parallel; normalizes inputs; computes field-level diffs (`before` → `after`); captures `schemaHash` and `expectedTargetSnapshots`; and returns a `planId` with an expiry timestamp.
- **Phase 2 — `ImportCoordinator.executePlan()`**:
  1. Checks plan ownership, expiry, invalidation flag, and an active `planId` lock (preventing double-clicks/duplicate submissions).
  2. Acquires an in-process (or distributed) mutex keyed by `${collectionId}:${locale}` so concurrent studio imports cannot interleave.
  3. Re-fetches schema and items to verify zero drift against `expectedTargetSnapshots` and `schemaHash`.
  4. Executes each `Create` / `Update` with `isDraft: true`, writing **only** `patchFieldData` (preserving unmapped fields and blank optional summaries).
  5. Wraps each write in a `reconcileUncertainWrite()` fallback on network/timeout errors.

### 3. Write a Strict State-Machine CSV Parser (No Loose Regex Splitting)
A character-by-character RFC-4180 state machine is small (~120 lines), dependency-free, and handles edge cases that break naive `.split(',')` or regex parsers:
- Multiline cells inside quotes (`\n` / `\r\n`)
- Escaped quotes (`""`)
- UTF-8 BOM stripping and fatal UTF-8 decoding (`TextDecoder('utf-8', { fatal: true })`)
- Exact column-count enforcement per row and duplicate/blank header rejection.

### 4. Design the UI Around Explicit Workflow States & Accessibility
Structure the frontend as a 4-step state machine (`Upload` → `Map` → `Preview` → `Results`) matching the Figma handoff states:
- **Upload**: Collection selector, keyboard-accessible dropzone (`Enter`/`Space`), and one-click demo fixture loaders for quick portfolio verification.
- **Map**: Side-by-side field mapper + 5-row CSV sample table; changing any mapping or replacing the file immediately invalidates the active server plan.
- **Preview**: Filter pills (`All`, `Create`, `Update`, `Unchanged`, `Conflict`) with live counts, inline `before → after` diffs, multi-reason conflict lists, and a disabled Commit button whenever `conflicts > 0` or `create + update === 0`.
- **Results & Recovery**: Per-row audit ledger, summary cards, direct link back to Webflow CMS, stale-preview recovery banner with a **Refresh Preview** action, and an optional **Sandbox CMS State** inspector to prove live content remains untouched.

### 5. Follow the Phased Verification Strategy
1. **Unit & Integration Tests First**: Automate CSV edge cases, the exact Section 4 conflict → corrected → rerun-unchanged sequence, actor authorization, drift detection, duplicate submission blocking, `Retry-After` handling, and post-timeout reconciliation.
2. **Accessibility & Responsive Pass**: Verify keyboard-only navigation, `aria-live="polite"` announcements on parse/preview/commit transitions, and narrow-screen table scrolling.
3. **End-to-End Portfolio Capture**: Run the 5-row conflict preview, correct to the 4-row CSV, commit drafts, and capture both previews plus the live-vs-staged comparison.
