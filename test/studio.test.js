import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCsv, CsvParseError } from '../src/csv/parser.js';
import { SandboxCmsClient } from '../src/cms/sandboxClient.js';
import { WebflowCmsClient, WebflowApiError } from '../src/cms/webflowClient.js';
import { buildImportPlan, suggestMappings, PlanStore } from '../src/studio/planner.js';
import { ImportCoordinator } from '../src/studio/importer.js';
import { createStudioApp } from '../src/server.js';
import { encryptPayload, decryptPayload, resolveSessionKey } from '../src/auth/webflowOAuth.js';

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

  it('encrypts/decrypts OAuth session cookies and handles Webflow OAuth callback, site switching, and logout', async () => {
    const key = resolveSessionKey('test-secret-123');
    const token = encryptPayload({ siteId: 'site_1', token: 'secret_tok' }, key);
    assert.deepEqual(decryptPayload(token, key), { siteId: 'site_1', token: 'secret_tok' });
    assert.equal(decryptPayload(`${token}tamper`, key), null);

    const mockFetch = async (url) => {
      if (url === 'https://api.webflow.com/oauth/access_token') {
        return new Response(JSON.stringify({ access_token: 'wf_oauth_tok_123' }), { status: 200 });
      }
      if (url === 'https://api.webflow.com/v2/sites') {
        return new Response(
          JSON.stringify({
            sites: [
              { id: 'site_a', displayName: 'Site A', shortName: 'site-a' },
              { id: 'site_b', displayName: 'Site B', shortName: 'site-b' }
            ]
          }),
          { status: 200 }
        );
      }
      if (url === 'https://api.webflow.com/v2/sites/site_a/collections' || url === 'https://api.webflow.com/v2/sites/site_b/collections') {
        return new Response(JSON.stringify({ collections: [{ id: 'col_1', displayName: 'Resources', slug: 'resources', fields: [] }] }), {
          status: 200
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const { server } = createStudioApp({
      requireConnect: true,
      oauthClientId: 'cid_test',
      oauthClientSecret: 'csec_test',
      sessionSecret: 'test-secret-123',
      fetchImpl: mockFetch
    });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      // 0. Before connecting -> disconnected state
      const discCfg = await fetch(`${base}/api/studio/config`).then((r) => r.json());
      assert.equal(discCfg.mode, 'disconnected');
      assert.equal(discCfg.authenticated, false);
      assert.deepEqual(discCfg.collections, []);
      const discParse = await fetch(`${base}/api/studio/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText: 'a\n1' })
      });
      assert.equal(discParse.status, 401);

      // 1. Initiate OAuth -> get state cookie + redirect
      const authRes = await fetch(`${base}/api/studio/auth/webflow`, { redirect: 'manual' });
      assert.equal(authRes.status, 302);
      const location = authRes.headers.get('location');
      assert.match(location, /^https:\/\/webflow\.com\/oauth\/authorize\?/);
      const stateParam = new URL(location).searchParams.get('state');
      const stateCookie = authRes.headers.getSetCookie()[0].split(';')[0];

      // 2. Callback exchanges code -> sets encrypted session cookie
      const cbRes = await fetch(`${base}/api/auth/webflow/callback?code=abc&state=${stateParam}`, {
        headers: { Cookie: stateCookie },
        redirect: 'manual'
      });
      assert.equal(cbRes.status, 302);
      const sessionCookie = cbRes.headers.getSetCookie().find((c) => c.startsWith('wf_studio_session=')).split(';')[0];

      // 3. Config reflects OAuth session & sites (without leaking token)
      const cfg = await fetch(`${base}/api/studio/config`, { headers: { Cookie: sessionCookie } }).then((r) => r.json());
      assert.equal(cfg.mode, 'webflow');
      assert.equal(cfg.authenticated, true);
      assert.equal(cfg.siteId, 'site_a');
      assert.equal(cfg.sites.length, 2);
      assert.equal(JSON.stringify(cfg).includes('wf_oauth_tok_123'), false);

      // 4. Switch site to site_b
      const switchRes = await fetch(`${base}/api/studio/auth/site`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ siteId: 'site_b' })
      });
      assert.equal(switchRes.status, 200);
      const updatedCookie = switchRes.headers.getSetCookie()[0].split(';')[0];
      const cfg2 = await fetch(`${base}/api/studio/config`, { headers: { Cookie: updatedCookie } }).then((r) => r.json());
      assert.equal(cfg2.siteId, 'site_b');

      // 5. Logout clears session
      const outRes = await fetch(`${base}/api/studio/auth/logout`, { method: 'POST', headers: { Cookie: updatedCookie } });
      assert.equal(outRes.status, 200);

      // 6. Manual token connect stores encrypted session cookie & populates sites
      const tokRes = await fetch(`${base}/api/studio/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wf_manual_tok_999' })
      });
      assert.equal(tokRes.status, 200);
      const tokCookie = tokRes.headers.getSetCookie().find((c) => c.startsWith('wf_studio_session=')).split(';')[0];
      const cfg3 = await fetch(`${base}/api/studio/config`, { headers: { Cookie: tokCookie } }).then((r) => r.json());
      assert.equal(cfg3.authenticated, true);
      assert.equal(cfg3.sites.length, 2);
      assert.equal(JSON.stringify(cfg3).includes('wf_manual_tok_999'), false);
    } finally {
      server.close();
    }
  });

  it('serves /privacy, /terms, /help and streams async commit progress via SSE', async () => {
    const { server } = createStudioApp();
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      for (const page of ['/privacy', '/terms', '/help']) {
        const res = await fetch(`${base}${page}`);
        assert.equal(res.status, 200);
      }

      const csvText = 'Title,URL Slug,Description,Category Slug\nAsync Item,async-item,Streamed draft,guides';
      const mapping = { name: 'Title', slug: 'URL Slug', summary: 'Description', category: 'Category Slug' };
      const prev = await fetch(`${base}/api/studio/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collectionId: 'col_resources', locale: 'en', csvText, mapping })
      }).then((r) => r.json());

      const asyncRes = await fetch(`${base}/api/studio/plans/${prev.plan.planId}/commit?async=1`, { method: 'POST' });
      assert.equal(asyncRes.status, 202);
      const { jobId } = await asyncRes.json();
      assert.ok(jobId);

      const sseText = await fetch(`${base}/api/studio/jobs/${jobId}/stream`).then((r) => r.text());
      assert.match(sseText, /event: done/);
      assert.match(sseText, /"created":1/);

      // Export collection CSV endpoint
      const exportRes = await fetch(`${base}/api/studio/collections/col_resources/export`);
      assert.equal(exportRes.status, 200);
      assert.match(exportRes.headers.get('content-type'), /text\/csv/);
      const exportCsv = await exportRes.text();
      assert.match(exportCsv, /getting-started/);
      assert.match(exportCsv, /async-item/);
    } finally {
      server.close();
    }
  });

  it('validates Number, Switch, Option, Email, and Link field types', async () => {
    const mockCms = {
      async getCollectionSchema() {
        return {
          id: 'col_custom',
          displayName: 'Custom',
          slug: 'custom',
          schemaVersion: '1',
          fields: [
            { slug: 'name', displayName: 'Name', type: 'PlainText', isRequired: true },
            { slug: 'slug', displayName: 'Slug', type: 'PlainText', isRequired: true },
            { slug: 'order', displayName: 'Order', type: 'Number', isRequired: false },
            { slug: 'featured', displayName: 'Featured', type: 'Switch', isRequired: false },
            {
              slug: 'tier',
              displayName: 'Tier',
              type: 'Option',
              isRequired: false,
              validations: { options: [{ id: 'opt_pro', name: 'Pro' }] }
            },
            { slug: 'contact', displayName: 'Contact', type: 'Email', isRequired: false },
            { slug: 'website', displayName: 'Website', type: 'Link', isRequired: false }
          ]
        };
      },
      async listStagedItems() {
        return [];
      },
      async listLiveItems() {
        return [];
      }
    };

    const mapping = {
      name: 'Name',
      slug: 'Slug',
      order: 'Order',
      featured: 'Featured',
      tier: 'Tier',
      contact: 'Contact',
      website: 'Website'
    };

    const validCsv = parseCsv(
      'Name,Slug,Order,Featured,Tier,Contact,Website\n' +
        'Valid,valid-item,42,yes,Pro,hi@example.com,https://example.com'
    );
    const okPlan = await buildImportPlan({
      cmsClient: mockCms,
      collectionId: 'col_custom',
      locale: 'en',
      parsedCsv: validCsv,
      mapping,
      actor: 'tester'
    });
    assert.equal(okPlan.counts.create, 1);
    assert.equal(okPlan.rows[0].patchFieldData.order, 42);
    assert.equal(okPlan.rows[0].patchFieldData.featured, true);
    assert.equal(okPlan.rows[0].patchFieldData.tier, 'opt_pro');

    const badCsv = parseCsv(
      'Name,Slug,Order,Featured,Tier,Contact,Website\n' +
        'Bad,bad-item,not-a-num,maybe,Enterprise,bad-email,ftp://invalid'
    );
    const badPlan = await buildImportPlan({
      cmsClient: mockCms,
      collectionId: 'col_custom',
      locale: 'en',
      parsedCsv: badCsv,
      mapping,
      actor: 'tester'
    });
    assert.equal(badPlan.counts.conflict, 1);
    assert.equal(badPlan.rows[0].issues.length, 5);
  });

  it('supports MultiReference, DateTime, excludedRowNumbers, skipConflicts, and persistent JOBS_STORE_PATH', async () => {
    const tmpDir = await fs.mkdtemp(path.join(path.dirname(FIXTURES_DIR), 'tmp-jobs-'));
    const storePath = path.join(tmpDir, 'jobs.json');

    try {
      const cms = new SandboxCmsClient();
      const origSchema = cms.getCollectionSchema.bind(cms);
      cms.getCollectionSchema = async (colId) => {
        const s = await origSchema(colId);
        if (colId === 'col_resources') {
          s.fields.push(
            {
              slug: 'tags',
              displayName: 'Tags',
              type: 'MultiReference',
              isRequired: false,
              validations: { collectionId: 'col_resource_categories' }
            },
            { slug: 'published-date', displayName: 'Published Date', type: 'DateTime', isRequired: false }
          );
        }
        return s;
      };

      const csv = parseCsv(
        'Title,URL Slug,Description,Category Slug,Tags,Published Date\n' +
          'Item One,item-one,Desc,guides,"guides, release-notes",2026-12-07\n' +
          'Item Two,item-two,Desc,guides,guides,2026-12-08\n' +
          'Bad Row,bad-row,Desc,missing-cat,guides,not-a-date'
      );
      const mapping = {
        name: 'Title',
        slug: 'URL Slug',
        summary: 'Description',
        category: 'Category Slug',
        tags: 'Tags',
        'published-date': 'Published Date'
      };

      const plan = await buildImportPlan({
        cmsClient: cms,
        collectionId: 'col_resources',
        locale: 'en',
        parsedCsv: csv,
        mapping,
        actor: 'alice'
      });

      assert.equal(plan.counts.create, 2);
      assert.equal(plan.counts.conflict, 1);
      assert.deepEqual(plan.rows[0].patchFieldData.tags, ['item_cat_guides', 'item_cat_release_notes']);
      assert.match(plan.rows[0].patchFieldData['published-date'], /^2026-12-07T/);
      assert.equal(plan.rows[2].issues.length, 2);

      const coord1 = new ImportCoordinator({ storePath });
      const job = await coord1.executePlan({
        plan,
        cmsClient: cms,
        actor: 'alice',
        excludedRowNumbers: [2],
        skipConflicts: true
      });
      assert.equal(job.summary.created, 1);
      assert.equal(job.summary.skipped, 2);

      // Reload from disk in a fresh coordinator instance
      const coord2 = new ImportCoordinator({ storePath });
      const loaded = coord2.getJob(job.jobId);
      assert.ok(loaded);
      assert.equal(loaded.summary.created, 1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('POST /api/studio/collections/:collectionId/fields creates fields and validates inputs', async () => {
    const cms = new SandboxCmsClient();
    const { server } = createStudioApp({ cmsClient: cms, requireConnect: false });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      // 1. Create a PlainText field
      const res1 = await fetch(`${base}/api/studio/collections/col_resources/fields`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Reading Time',
          type: 'PlainText',
          helpText: 'Estimated reading time',
          isRequired: false
        })
      });
      assert.equal(res1.status, 201);
      const data1 = await res1.json();
      assert.equal(data1.field.slug, 'reading-time');
      assert.equal(data1.field.type, 'PlainText');
      assert.ok(data1.schema.fields.some((f) => f.slug === 'reading-time'));

      // 2. Reject Option field with no choices
      const badOpt = await fetch(`${base}/api/studio/collections/col_resources/fields`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Level', type: 'Option', metadata: { options: [] } })
      });
      assert.equal(badOpt.status, 400);

      // 3. Create valid Option field
      const res2 = await fetch(`${base}/api/studio/collections/col_resources/fields`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Difficulty Level',
          type: 'Option',
          metadata: { options: [{ name: 'Beginner' }, { name: 'Advanced' }] }
        })
      });
      assert.equal(res2.status, 201);
      const data2 = await res2.json();
      assert.equal(data2.field.slug, 'difficulty-level');
      assert.equal(data2.field.validations.options.length, 2);
    } finally {
      server.close();
    }
  });

  it('returns empty array from listLiveItems when Webflow returns 404 for unpublished collection', async () => {
    const client = new WebflowCmsClient({
      token: 'tok_test',
      siteId: 'site_unpub',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ message: 'Requested resource not found', code: 'resource_not_found' }),
          { status: 404 }
        )
    });
    const items = await client.listLiveItems('col_unpub', 'primary');
    assert.deepEqual(items, []);
  });

  it('leaves missing optional MultiReference slugs empty when ignoreMissingOptionalRefs is true', async () => {
    const cms = new SandboxCmsClient();
    await cms.createCollectionField('col_resources', {
      displayName: 'Authors',
      type: 'MultiReference',
      isRequired: false,
      metadata: { collectionId: 'col_resource_categories' }
    });

    const csv = parseCsv(
      Buffer.from(
        'Name,Slug,Category,Authors\n' +
          'Post A,post-a,guides,guides; unknown-author\n' +
          'Post B,post-b,guides,missing-only\n',
        'utf8'
      )
    );
    const mapping = {
      name: 'Name',
      slug: 'Slug',
      category: 'Category',
      authors: 'Authors'
    };

    const plan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: csv,
      mapping,
      actor: 'alice',
      ignoreMissingOptionalRefs: true
    });

    assert.equal(plan.counts.conflict, 0);
    assert.equal(plan.counts.create, 2);
    assert.deepEqual(plan.rows[0].patchFieldData.authors, ['item_cat_guides']);
    assert.deepEqual(plan.rows[1].patchFieldData.authors, []);
  });

  it('halts remaining creates immediately when Webflow returns 409 CMS item limit error', async () => {
    const cms = new SandboxCmsClient();
    const csv = parseCsv(
      Buffer.from(
        'Name,Slug,Summary,Category\n' +
          'Item 1,item-1,S1,guides\n' +
          'Item 2,item-2,S2,guides\n' +
          'Item 3,item-3,S3,guides\n' +
          'Item 4,item-4,S4,guides\n',
        'utf8'
      )
    );
    const mapping = { name: 'Name', slug: 'Slug', summary: 'Summary', category: 'Category' };
    const plan = await buildImportPlan({
      cmsClient: cms,
      collectionId: 'col_resources',
      locale: 'en',
      parsedCsv: csv,
      mapping,
      actor: 'alice'
    });

    let createCalls = 0;
    const origCreate = cms.createStagedItem.bind(cms);
    cms.createStagedItem = async (...args) => {
      createCalls++;
      if (createCalls === 2) {
        throw new WebflowApiError(
          'Webflow API error (409): {"message":"Conflict: Conflict with server data: You\'ve created all the items in your CMS Database allowed on your current plan. Add CMS Hosting to create more.","code":"conflict"}',
          409
        );
      }
      return origCreate(...args);
    };

    const coord = new ImportCoordinator();
    const job = await coord.executePlan({ plan, cmsClient: cms, actor: 'alice' });

    assert.equal(createCalls, 2);
    assert.equal(job.limitReached, true);
    assert.equal(job.summary.created, 1);
    assert.equal(job.summary.failed, 1);
    assert.equal(job.summary.skipped, 2);
  });

  it('supports 100-item bulk API, chunked preview, and stateless batch commit up to 10,000 rows', async () => {
    // 1. Verify parser accepts >1,000 rows by default (e.g. 2,500 rows)
    const lines = ['Name,Slug,Summary,Category'];
    for (let i = 1; i <= 2500; i++) {
      lines.push(`Row ${i},row-${i},Summary ${i},guides`);
    }
    const bigCsv = parseCsv(Buffer.from(lines.join('\n'), 'utf8'));
    assert.equal(bigCsv.rows.length, 2500);

    // 2. Verify WebflowCmsClient chunks 150 creates into 2 bulk calls (100 + 50)
    const bulkRequests = [];
    const bulkClient = new WebflowCmsClient({
      token: 'tok_bulk',
      siteId: 'site_bulk',
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        bulkRequests.push({ method: init.method, url, count: body.items.length });
        return new Response(
          JSON.stringify({ items: body.items.map((_, idx) => ({ id: `item_${idx}` })) }),
          { status: 200 }
        );
      }
    });
    const payload150 = Array.from({ length: 150 }, (_, i) => ({ name: `Item ${i}`, slug: `item-${i}` }));
    const bulkCreated = await bulkClient.createStagedItemsBulk('col_1', 'primary', payload150);
    assert.equal(bulkCreated.length, 150);
    assert.equal(bulkRequests.length, 2);
    assert.equal(bulkRequests[0].count, 100);
    assert.equal(bulkRequests[1].count, 50);

    // 3. Verify /api/studio/preview-chunk + /api/studio/commit-batch end-to-end
    const cms = new SandboxCmsClient();
    const { server } = createStudioApp({ cmsClient: cms, requireConnect: false });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      const prevRes = await fetch(`${base}/api/studio/preview-chunk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collectionId: 'col_resources',
          locale: 'en',
          headers: ['Name', 'Slug', 'Summary', 'Category'],
          rows: [
            { rowNumber: 1, values: { Name: 'Chunk A', Slug: 'chunk-a', Summary: 'A', Category: 'guides' } },
            { rowNumber: 2, values: { Name: 'Chunk B', Slug: 'chunk-b', Summary: 'B', Category: 'guides' } },
            { rowNumber: 3, values: { Name: 'Dup C', Slug: 'dup-across', Summary: 'C', Category: 'guides' } }
          ],
          mapping: { name: 'Name', slug: 'Slug', summary: 'Summary', category: 'Category' },
          duplicateSlugs: { 'dup-across': 2 }
        })
      });
      assert.equal(prevRes.status, 200);
      const { chunk } = await prevRes.json();
      assert.equal(chunk.counts.create, 2);
      assert.equal(chunk.counts.conflict, 1);

      const commitRes = await fetch(`${base}/api/studio/commit-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collectionId: 'col_resources',
          locale: 'en',
          schemaHash: chunk.schemaHash,
          rows: chunk.rows.filter((r) => r.classification === 'Create')
        })
      });
      assert.equal(commitRes.status, 200);
      const { batch } = await commitRes.json();
      assert.equal(batch.summary.created, 2);
      assert.equal(batch.summary.failed, 0);
    } finally {
      server.close();
    }
  });

  it('supports Batch Field Creation, Name/Slug Refs, Auto-Slugify, Column Transforms, and Markdown to RichText', async () => {
    const cms = new SandboxCmsClient();
    const { server } = createStudioApp({ cmsClient: cms, requireConnect: false });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      // 1. Batch create multiple CMS fields (RichText Body + PlainText Image)
      const batchRes = await fetch(`${base}/api/studio/collections/col_resources/fields/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: [
            { displayName: 'Body', type: 'RichText', csvCol: 'Body' },
            { displayName: 'Hero Image', type: 'Image', csvCol: 'Hero Image' },
            { displayName: 'Bad Ref', type: 'Reference', csvCol: 'Bad Ref' }
          ]
        })
      });
      assert.equal(batchRes.status, 200);
      const batchData = await batchRes.json();
      assert.equal(batchData.created.length, 2);
      assert.equal(batchData.failed.length, 1);

      // 2. Preview with autoGenerateSlug, Name-based Reference matching, transforms & Markdown->RichText
      const csv = parseCsv(
        Buffer.from(
          'Name,Category,Hero Image,Summary,Body\n' +
            '"Hello World Post!","Guides","/img/hero.png","","' +
            '# Heading\n\nSome **bold** text.\n\n```js\nconst x = 1;\n```\n\n$$E = mc^2$$' +
            '"\n',
          'utf8'
        )
      );

      const plan = await buildImportPlan({
        cmsClient: cms,
        collectionId: 'col_resources',
        locale: 'en',
        parsedCsv: csv,
        mapping: {
          name: 'Name',
          category: 'Category',
          'hero-image': 'Hero Image',
          summary: 'Summary',
          body: 'Body'
        },
        actor: 'alice',
        autoGenerateSlug: true,
        transforms: {
          'hero-image': [{ type: 'prefix', value: 'https://cdn.example.com' }],
          summary: [{ type: 'defaultFallback', value: 'Default summary' }],
          body: [{ type: 'markdownToHtml' }]
        }
      });

      assert.equal(plan.counts.conflict, 0);
      assert.equal(plan.counts.create, 1);
      const row = plan.rows[0];
      assert.equal(row.slug, 'hello-world-post');
      assert.equal(row.patchFieldData.category, 'item_cat_guides'); // Matched by Display Name "Guides"
      assert.equal(row.patchFieldData['hero-image'], 'https://cdn.example.com/img/hero.png');
      assert.equal(row.patchFieldData.summary, 'Default summary');
      assert.match(row.patchFieldData.body, /<h1>Heading<\/h1>/);
      assert.match(row.patchFieldData.body, /<strong>bold<\/strong>/);
      assert.match(row.patchFieldData.body, /<pre><code class="language-js">const x = 1;<\/code><\/pre>/);
      assert.match(row.patchFieldData.body, /<div class="math-block">\$\$E = mc\^2\$\$<\/div>/);
    } finally {
      server.close();
    }
  });

  it('supports SSRF-safe CSV URL / Google Sheets fetch, conditional row filtering, and Draft/Staged/Archived publish states', async () => {
    const cms = new SandboxCmsClient();
    const fetchedUrls = [];
    const mockFetch = async (url) => {
      fetchedUrls.push(String(url));
      if (String(url).includes('html-page')) {
        return new Response('<html>Sign in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response('Name,Slug,Category,Status\nSheet Row,sheet-row,guides,Staged\n', {
        status: 200,
        headers: { 'Content-Type': 'text/csv' }
      });
    };

    const { server, coordinator } = createStudioApp({
      cmsClient: cms,
      requireConnect: false,
      fetchImpl: mockFetch
    });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      // 1. SSRF / non-HTTPS blocks
      for (const badUrl of [
        'http://example.com/data.csv',
        'https://localhost/secret.csv',
        'https://169.254.169.254/latest/meta-data'
      ]) {
        const badRes = await fetch(`${base}/api/studio/fetch-csv`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: badUrl })
        });
        assert.equal(badRes.status, 400);
      }

      // 2. HTML response rejected cleanly
      const htmlRes = await fetch(`${base}/api/studio/fetch-csv`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/html-page' })
      });
      assert.equal(htmlRes.status, 400);

      // 3. Google Sheets URL rewritten to /export?format=csv&gid=...
      const gsRes = await fetch(`${base}/api/studio/fetch-csv`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://docs.google.com/spreadsheets/d/sheetXYZ123/edit#gid=456' })
      });
      assert.equal(gsRes.status, 200);
      const gsData = await gsRes.json();
      assert.equal(fetchedUrls.at(-1), 'https://docs.google.com/spreadsheets/d/sheetXYZ123/export?format=csv&gid=456');
      assert.match(gsData.csvText, /Sheet Row/);

      // 4. Conditional rowFilter + Draft/Staged/Archived publish states + Live rejection
      const csv = parseCsv(
        Buffer.from(
          'Name,Slug,Category,Status,PubState\n' +
            'Draft Post,draft-post,guides,Ready,Draft\n' +
            'Staged Post,staged-post,guides,Ready,Staged\n' +
            'Archived Post,arch-post,guides,Ready,Archived\n' +
            'Skipped Row,skip-row,guides,Skip,Draft\n' +
            'Unsafe Live,unsafe-live,guides,Ready,Live\n',
          'utf8'
        )
      );

      const plan = await buildImportPlan({
        cmsClient: cms,
        collectionId: 'col_resources',
        locale: 'en',
        parsedCsv: csv,
        mapping: { name: 'Name', slug: 'Slug', category: 'Category', __publishState: 'PubState' },
        actor: 'alice',
        rowFilter: { column: 'Status', operator: 'equals', value: 'Ready' }
      });

      assert.equal(plan.counts.filtered, 1);
      assert.equal(plan.counts.create, 3);
      assert.equal(plan.counts.conflict, 1);
      assert.match(plan.rows[3].issues[0], /Invalid publish state "Live"/);

      const batch = await coordinator.executeBatchCommit({
        cmsClient: cms,
        collectionId: 'col_resources',
        locale: 'en',
        schemaHash: plan.schemaHash,
        rows: plan.rows.filter((r) => r.classification === 'Create'),
        actor: 'alice'
      });
      assert.equal(batch.summary.created, 3);

      const staged = await cms.listStagedItems('col_resources', 'en');
      const bySlug = new Map(staged.map((i) => [i.fieldData.slug, i]));
      assert.equal(bySlug.get('draft-post').isDraft, true);
      assert.equal(bySlug.get('draft-post').isArchived, false);
      assert.equal(bySlug.get('staged-post').isDraft, false);
      assert.equal(bySlug.get('staged-post').isArchived, false);
      assert.equal(bySlug.get('arch-post').isArchived, true);
    } finally {
      server.close();
    }
  });
});
