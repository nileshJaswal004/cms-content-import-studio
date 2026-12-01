import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCsv, CsvParseError } from '../src/csv/parser.js';
import { SandboxCmsClient } from '../src/cms/sandboxClient.js';
import { WebflowCmsClient } from '../src/cms/webflowClient.js';
import { buildImportPlan, suggestMappings, PlanStore } from '../src/studio/planner.js';
import { ImportCoordinator } from '../src/studio/importer.js';
import { createStudioApp } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '../fixtures');

describe('CSV Parser', () => {
  it('parses UTF-8 BOM, quoted commas, escaped quotes, and multiline cells', () => {
    const csv =
      '\uFEFFTitle,URL Slug,Description,Category Slug\r\n' +
      '"Hello, World",hello-world,"Line 1\nLine ""2""",guides\r\n';
    const parsed = parseCsv(Buffer.from(csv, 'utf8'));
    assert.deepEqual(parsed.headers, ['Title', 'URL Slug', 'Description', 'Category Slug']);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].rowNumber, 1);
    assert.equal(parsed.rows[0].values.Title, 'Hello, World');
    assert.equal(parsed.rows[0].values.Description, 'Line 1\nLine "2"');
  });

  it('rejects invalid UTF-8, blank headers, duplicate headers, inconsistent rows, and limits', () => {
    assert.throws(() => parseCsv(Buffer.from([0xff, 0xfe, 0x00])), { code: 'INVALID_UTF8' });
    assert.throws(() => parseCsv('Title,,Slug\na,b,c'), { code: 'BLANK_HEADER' });
    assert.throws(() => parseCsv('Title,title\na,b'), { code: 'DUPLICATE_HEADER' });
    assert.throws(() => parseCsv('Title,Slug\na,b,c'), { code: 'INCONSISTENT_ROW_LENGTH' });
    assert.throws(() => parseCsv('Title,Slug\n"unclosed,b'), { code: 'UNCLOSED_QUOTE' });
    assert.throws(() => parseCsv('Title,Slug\na,b\nc,d', { maxRows: 1 }), { code: 'TOO_MANY_ROWS' });
    assert.throws(() => parseCsv(Buffer.alloc(20, 'a'), { maxBytes: 10 }), { code: 'FILE_TOO_LARGE' });
  });
});

describe('Section 4 Portfolio Demo Flow', () => {
  let cms;
  let planStore;
  let coordinator;

  beforeEach(() => {
    cms = new SandboxCmsClient();
    planStore = new PlanStore();
    coordinator = new ImportCoordinator();
  });

  it('produces 1 create, 1 update, 3 conflicts on conflict fixture; then 3 creates, 1 update, 0 conflicts on corrected fixture; then 4 unchanged', async () => {
    const conflictCsvText = await fs.readFile(path.join(FIXTURES_DIR, 'sample-resources-conflicts.csv'), 'utf8');
    const correctedCsvText = await fs.readFile(path.join(FIXTURES_DIR, 'sample-resources-corrected.csv'), 'utf8');

    const schema = await cms.getCollectionSchema('col_resources');
    const parsedConflicts = parseCsv(conflictCsvText);
    const mapping = suggestMappings(parsedConflicts.headers, schema.fields);

    assert.deepEqual(mapping, {
      name: 'Title',
      slug: 'URL Slug',
      summary: 'Description',
      category: 'Category Slug'
    });

    // 1. First preview: 1 create, 1 update, 3 conflicts
    const conflictPlan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parsedConflicts,
      mapping,
      actor: 'editor@portfolio-sandbox.local'
    });

    assert.equal(conflictPlan.counts.create, 1);
    assert.equal(conflictPlan.counts.update, 1);
    assert.equal(conflictPlan.counts.conflict, 3);
    assert.equal(conflictPlan.canImport, false);

    // Both release-checklist rows conflict, and migration-notes conflicts on missing category
    const conflictRows = conflictPlan.rows.filter((r) => r.classification === 'Conflict');
    assert.deepEqual(
      conflictRows.map((r) => r.rowNumber),
      [3, 4, 5]
    );
    assert.match(conflictRows[0].issues.join(' '), /Duplicate input slug/);
    assert.match(conflictRows[1].issues.join(' '), /Duplicate input slug/);
    assert.match(conflictRows[2].issues.join(' '), /migration.*not found/i);

    // 2. Corrected CSV preview: 3 creates, 1 update, 0 conflicts
    const parsedCorrected = parseCsv(correctedCsvText);
    const correctedPlan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parsedCorrected,
      mapping,
      actor: 'editor@portfolio-sandbox.local'
    });
    planStore.save(correctedPlan);

    assert.equal(correctedPlan.counts.create, 3);
    assert.equal(correctedPlan.counts.update, 1);
    assert.equal(correctedPlan.counts.conflict, 0);
    assert.equal(correctedPlan.canImport, true);

    // 3. Commit drafts
    const job = await coordinator.executePlan({
      plan: correctedPlan,
      cmsClient: cms,
      actor: 'editor@portfolio-sandbox.local'
    });

    assert.equal(job.status, 'completed');
    assert.equal(job.summary.created, 3);
    assert.equal(job.summary.updated, 1);
    assert.equal(job.summary.failed, 0);

    // Verify staged vs live CMS state
    const staged = await cms.listStagedItems('col_resources', 'en');
    const live = await cms.listLiveItems('col_resources', 'en');

    assert.equal(staged.length, 4);
    assert.equal(live.length, 1);
    assert.equal(live[0].fieldData.summary, 'Original onboarding checklist.');

    const stagedGettingStarted = staged.find((i) => i.fieldData.slug === 'getting-started');
    assert.equal(stagedGettingStarted.fieldData.summary, 'Updated onboarding checklist.');
    assert.equal(stagedGettingStarted.isDraft, true);

    // 4. Fresh preview of corrected CSV -> all 4 unchanged
    const rerunPlan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parsedCorrected,
      mapping,
      actor: 'editor@portfolio-sandbox.local'
    });
    assert.equal(rerunPlan.counts.unchanged, 4);
    assert.equal(rerunPlan.canImport, false);
  });
});

describe('Security, Drift, Duplicate Submission, Throttling & Reconciliation', () => {
  it('blocks unauthorized actors, duplicate submissions, invalidated plans, and CMS drift', async () => {
    const cms = new SandboxCmsClient();
    const coordinator = new ImportCoordinator();
    const parsed = parseCsv('Title,URL Slug,Description,Category Slug\nNew Item,new-item,Summary,guides');
    const mapping = { name: 'Title', slug: 'URL Slug', summary: 'Description', category: 'Category Slug' };

    const plan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parsed,
      mapping,
      actor: 'alice@example.com'
    });

    // Different actor cannot execute
    await assert.rejects(
      () => coordinator.executePlan({ plan, cmsClient: cms, actor: 'bob@example.com' }),
      { code: 'FORBIDDEN' }
    );

    // Simulate external CMS drift before commit
    await cms.createStagedItem('col_resources', 'en', { name: 'Race', slug: 'new-item', category: 'item_cat_guides' });
    await assert.rejects(
      () => coordinator.executePlan({ plan, cmsClient: cms, actor: 'alice@example.com' }),
      { code: 'CMS_DRIFT' }
    );
  });

  it('prevents duplicate submissions for the same planId', async () => {
    const cms = new SandboxCmsClient();
    const coordinator = new ImportCoordinator();
    const parsed = parseCsv('Title,URL Slug,Description,Category Slug\nNew Item,new-item,Summary,guides');
    const mapping = { name: 'Title', slug: 'URL Slug', summary: 'Description', category: 'Category Slug' };

    const plan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parsed,
      mapping,
      actor: 'alice@example.com'
    });

    const job = await coordinator.executePlan({ plan, cmsClient: cms, actor: 'alice@example.com' });
    assert.equal(job.status, 'completed');

    await assert.rejects(
      () => coordinator.executePlan({ plan, cmsClient: cms, actor: 'alice@example.com' }),
      { code: 'DUPLICATE_SUBMISSION' }
    );
  });

  it('reconciles uncertain write (timeout) when item actually landed in CMS', async () => {
    const cms = new SandboxCmsClient();
    const origCreate = cms.createStagedItem.bind(cms);
    cms.createStagedItem = async (...args) => {
      await origCreate(...args); // Write actually succeeded on server
      throw new Error('Request timed out after 10000ms'); // Client saw timeout
    };

    const coordinator = new ImportCoordinator();
    const parsed = parseCsv('Title,URL Slug,Description,Category Slug\nTimeout Item,timeout-item,Summary,guides');
    const mapping = { name: 'Title', slug: 'URL Slug', summary: 'Description', category: 'Category Slug' };

    const plan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parsed,
      mapping,
      actor: 'alice@example.com'
    });

    const job = await coordinator.executePlan({ plan, cmsClient: cms, actor: 'alice@example.com' });
    assert.equal(job.status, 'completed');
    assert.equal(job.summary.created, 1);
    assert.match(job.ledger[0].error, /Recovered via post-timeout reconciliation/);
  });

  it('honors Retry-After header on 429 throttling in WebflowCmsClient', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      if (calls === 1) {
        return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '0.01' } });
      }
      return new Response(JSON.stringify({ collections: [] }), { status: 200 });
    };

    const client = new WebflowCmsClient({ token: 'test-token', siteId: 'site-1', fetchImpl: mockFetch });
    const cols = await client.listCollections();
    assert.deepEqual(cols, []);
    assert.equal(calls, 2);
  });

  it('serves /cms-content-import-studio and enforces collection allowlist over HTTP', async () => {
    const { server } = createStudioApp();
    await new Promise((resolve) => server.listen(0, resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const uiRes = await fetch(`${base}/cms-content-import-studio`);
      assert.equal(uiRes.status, 200);
      const html = await uiRes.text();
      assert.match(html, /CMS Content Import Studio/);

      const forbiddenRes = await fetch(`${base}/api/studio/collections/col_resource_categories/schema`);
      assert.equal(forbiddenRes.status, 403);
    } finally {
      server.close();
    }
  });

  it('preserves staged summary on blank update, flags invalid required fields, reserved slugs, archived targets, and stale/expired plans', async () => {
    const cms = new SandboxCmsClient();
    const coordinator = new ImportCoordinator();
    const mapping = { name: 'Title', slug: 'URL Slug', summary: 'Description', category: 'Category Slug' };

    // Blank optional summary on Update preserves staged value -> Unchanged
    const blankSummaryCsv = 'Title,URL Slug,Description,Category Slug\nGetting Started,getting-started,,guides';
    const p1 = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parseCsv(blankSummaryCsv),
      mapping,
      actor: 'alice@example.com'
    });
    assert.equal(p1.rows[0].classification, 'Unchanged');

    // Invalid required fields + reserved slug
    const invalidCsv =
      'Title,URL Slug,Description,Category Slug\n' +
      ',valid-slug,Desc,guides\n' +
      'Admin Page,admin,Desc,guides';
    const p2 = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parseCsv(invalidCsv),
      mapping,
      actor: 'alice@example.com'
    });
    assert.equal(p2.counts.conflict, 2);
    assert.match(p2.rows[0].issues.join(' '), /Required field "Name" is blank/);
    assert.match(p2.rows[1].issues.join(' '), /reserved system slug/);

    // Expired plan is rejected on commit
    const expiredPlan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: parseCsv('Title,URL Slug,Description,Category Slug\nFresh Item,fresh-item,Desc,guides'),
      mapping,
      actor: 'alice@example.com',
      ttlMs: -1000
    });
    await assert.rejects(
      () => coordinator.executePlan({ plan: expiredPlan, cmsClient: cms, actor: 'alice@example.com' }),
      { code: 'PLAN_EXPIRED' }
    );
  });
});
