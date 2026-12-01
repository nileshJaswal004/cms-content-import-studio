/**
 * Client-side Sandbox Simulator for GitHub Pages / static hosting.
 * Mirrors the server-side CSV parser, dry-run planner, and staged-vs-live CMS model
 * when no Node.js backend is present.
 */

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['new', 'edit', 'admin', 'api', 'cms', 'index', 'preview', 'draft']);
const FIELD_HEADER_ALIASES = {
  name: ['name', 'title', 'resource name', 'resource title', 'heading'],
  slug: ['slug', 'url slug', 'url-slug', 'permalink', 'handle'],
  summary: ['summary', 'description', 'excerpt', 'blurb', 'intro'],
  category: ['category', 'category slug', 'category-slug', 'categories', 'type']
};

const FIXTURES = {
  'sample-resources-conflicts.csv': [
    'Title,URL Slug,Description,Category Slug',
    'Getting Started,getting-started,Updated onboarding checklist.,guides',
    'API Quickstart,api-quickstart,Make your first API request.,guides',
    'Release Checklist,release-checklist,Steps to run before release.,release-notes',
    'Release Checklist Copy,RELEASE-CHECKLIST,Duplicate slug example.,release-notes',
    'Migration Notes,migration-notes,Move existing content safely.,migration'
  ].join('\n'),
  'sample-resources-corrected.csv': [
    'Title,URL Slug,Description,Category Slug',
    'Getting Started,getting-started,Updated onboarding checklist.,guides',
    'API Quickstart,api-quickstart,Make your first API request.,guides',
    'Release Checklist,release-checklist,Steps to run before release.,release-notes',
    'Migration Notes,migration-notes,Move existing content safely.,guides'
  ].join('\n')
};

function uid(prefix) {
  return `${prefix}_${Math.random().toString(16).slice(2, 10)}`;
}

function createInitialState() {
  const seedTime = '2026-11-01T10:00:00.000Z';
  const catGuides = {
    id: 'item_cat_guides',
    cmsLocaleId: 'en',
    isArchived: false,
    isDraft: false,
    lastUpdated: seedTime,
    fieldData: { name: 'Guides', slug: 'guides' }
  };
  const catReleaseNotes = {
    id: 'item_cat_release_notes',
    cmsLocaleId: 'en',
    isArchived: false,
    isDraft: false,
    lastUpdated: seedTime,
    fieldData: { name: 'Release Notes', slug: 'release-notes' }
  };
  const resGettingStarted = {
    id: 'item_res_getting_started',
    cmsLocaleId: 'en',
    isArchived: false,
    isDraft: false,
    lastUpdated: seedTime,
    fieldData: {
      name: 'Getting Started',
      slug: 'getting-started',
      summary: 'Original onboarding checklist.',
      category: 'item_cat_guides'
    }
  };

  return {
    schema: {
      id: 'col_resources',
      displayName: 'Resources',
      singularName: 'Resource',
      slug: 'resources',
      fields: [
        { id: 'fld_res_name', slug: 'name', displayName: 'Name', type: 'PlainText', isRequired: true },
        { id: 'fld_res_slug', slug: 'slug', displayName: 'Slug', type: 'PlainText', isRequired: true },
        { id: 'fld_res_summary', slug: 'summary', displayName: 'Summary', type: 'PlainText', isRequired: false },
        { id: 'fld_res_category', slug: 'category', displayName: 'Category', type: 'Reference', isRequired: true }
      ]
    },
    categories: [catGuides, catReleaseNotes],
    stagedResources: [structuredClone(resGettingStarted)],
    liveResources: [structuredClone(resGettingStarted)],
    plans: new Map(),
    committedPlans: new Set()
  };
}

let db = createInitialState();

function parseCsvBrowser(rawText) {
  let text = String(rawText || '');
  if (new Blob([text]).size > 2 * 1024 * 1024) {
    throw new Error('CSV file exceeds maximum allowed size of 2 MB.');
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!text.trim()) throw new Error('CSV file is empty.');

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let started = false;
  let closedQuote = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          closedQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (closedQuote) {
      if (ch === ',') {
        row.push(field);
        field = '';
        started = false;
        closedQuote = false;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        started = false;
        closedQuote = false;
      } else {
        throw new Error(`Malformed CSV near row ${rows.length + 1}.`);
      }
      continue;
    }
    if (ch === '"') {
      if (started) throw new Error(`Malformed CSV near row ${rows.length + 1}.`);
      inQuotes = true;
      started = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      started = false;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      started = false;
    } else {
      field += ch;
      started = true;
    }
  }
  if (inQuotes) throw new Error(`Record ${rows.length} has an unclosed quote. Correct the file and upload it again.`);
  if (started || row.length > 0 || closedQuote) {
    row.push(field);
    rows.push(row);
  }
  while (rows.length > 0 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  if (rows.length === 0) throw new Error('CSV file contains no header row.');

  const headers = rows[0].map((h) => h.trim());
  const seen = new Set();
  for (let i = 0; i < headers.length; i++) {
    if (!headers[i]) throw new Error(`Blank header found at column ${i + 1}.`);
    const k = headers[i].toLowerCase();
    if (seen.has(k)) throw new Error(`Duplicate header "${headers[i]}" found.`);
    seen.add(k);
  }

  const dataRows = rows.slice(1);
  if (dataRows.length === 0) throw new Error('CSV file contains headers but no data rows.');
  if (dataRows.length > 1000) throw new Error('CSV exceeds maximum limit of 1,000 data rows.');

  const records = dataRows.map((r, idx) => {
    if (r.length !== headers.length) {
      throw new Error(`Row ${idx + 1} has ${r.length} column(s), expected ${headers.length}.`);
    }
    const values = {};
    headers.forEach((h, c) => (values[h] = r[c]));
    return { rowNumber: idx + 1, values };
  });

  return { headers, rows: records };
}

function suggestMappingsBrowser(headers, fields) {
  const mapping = {};
  const used = new Set();
  for (const f of fields) {
    const aliases = FIELD_HEADER_ALIASES[f.slug] || [f.slug];
    const match = headers.find((h) => !used.has(h) && aliases.includes(h.trim().toLowerCase()));
    mapping[f.slug] = match || '';
    if (match) used.add(match);
  }
  return mapping;
}

function buildPlanBrowser(csvText, mapping) {
  const parsed = parseCsvBrowser(csvText);
  const usedSources = new Map();
  for (const f of db.schema.fields) {
    const col = (mapping[f.slug] || '').trim();
    if (!col && f.isRequired) throw new Error(`Required CMS field "${f.displayName}" must be mapped.`);
    if (col) {
      if (usedSources.has(col)) throw new Error(`CSV column "${col}" is mapped to multiple fields.`);
      usedSources.set(col, f.slug);
    }
  }

  const catBySlug = new Map(db.categories.map((c) => [c.fieldData.slug.toLowerCase(), c]));
  const catById = new Map(db.categories.map((c) => [c.id, c]));
  const stagedBySlug = new Map(db.stagedResources.map((i) => [i.fieldData.slug.toLowerCase(), i]));
  const liveById = new Map(db.liveResources.map((i) => [i.id, i]));

  const slugCounts = new Map();
  const normRows = parsed.rows.map((r) => {
    const slug = String(r.values[mapping.slug] ?? '').trim().toLowerCase();
    if (slug) slugCounts.set(slug, (slugCounts.get(slug) || 0) + 1);
    return { ...r, slug };
  });

  const counts = { create: 0, update: 0, unchanged: 0, conflict: 0, total: normRows.length };
  const expectedSnapshots = {};
  const plannedRows = normRows.map((entry) => {
    const issues = [];
    const slug = entry.slug;
    if (!slug) issues.push('Required field "Slug" is blank.');
    else {
      if (!SLUG_REGEX.test(slug)) issues.push(`Slug "${slug}" must be lowercase hyphenated.`);
      if (RESERVED_SLUGS.has(slug)) issues.push(`Slug "${slug}" is a reserved system slug.`);
      if ((slugCounts.get(slug) || 0) > 1) {
        issues.push(`Duplicate input slug "${slug}" appears ${slugCounts.get(slug)} times in this CSV.`);
      }
    }

    const name = String(entry.values[mapping.name] ?? '').trim();
    if (!name) issues.push('Required field "Name" is blank.');

    const catSlug = String(entry.values[mapping.category] ?? '').trim().toLowerCase();
    const catItem = catSlug ? catBySlug.get(catSlug) : null;
    if (!catSlug) issues.push('Required reference field "Category" is blank.');
    else if (!catItem) issues.push(`Referenced Category "${catSlug}" was not found in published non-archived items.`);

    const summary = mapping.summary ? String(entry.values[mapping.summary] ?? '').trim() : '';
    const stagedMatch = slug ? stagedBySlug.get(slug) : null;
    const categoryDisplay = catItem
      ? { id: catItem.id, name: catItem.fieldData.name, slug: catSlug, label: `${catItem.fieldData.name} (${catSlug})` }
      : null;

    let classification;
    let targetItemId = null;
    const changedFields = [];
    const patchFieldData = {};

    if (!stagedMatch && issues.length === 0) {
      classification = 'Create';
      counts.create++;
      patchFieldData.name = name;
      patchFieldData.slug = slug;
      patchFieldData.summary = summary;
      patchFieldData.category = catItem.id;
    } else if (stagedMatch) {
      targetItemId = stagedMatch.id;
      expectedSnapshots[stagedMatch.id] = stagedMatch.lastUpdated;
      if (name && name !== stagedMatch.fieldData.name) {
        patchFieldData.name = name;
        changedFields.push({ fieldSlug: 'name', displayName: 'Name', before: stagedMatch.fieldData.name, after: name });
      }
      if (summary !== '' && summary !== (stagedMatch.fieldData.summary ?? '')) {
        patchFieldData.summary = summary;
        changedFields.push({ fieldSlug: 'summary', displayName: 'Summary', before: stagedMatch.fieldData.summary ?? '', after: summary });
      }
      if (catItem && catItem.id !== stagedMatch.fieldData.category) {
        const prevCat = catById.get(stagedMatch.fieldData.category);
        patchFieldData.category = catItem.id;
        changedFields.push({
          fieldSlug: 'category',
          displayName: 'Category',
          before: prevCat ? `${prevCat.fieldData.name} (${prevCat.fieldData.slug})` : '',
          after: categoryDisplay.label
        });
      }
      const liveMatch = liveById.get(stagedMatch.id);
      if (changedFields.length > 0 && liveMatch && (stagedMatch.isDraft || stagedMatch.lastUpdated !== liveMatch.lastUpdated)) {
        issues.push(`Live item "${slug}" has existing staged draft changes that this import would overwrite.`);
      }
      if (issues.length > 0) {
        classification = 'Conflict';
        counts.conflict++;
      } else if (changedFields.length === 0) {
        classification = 'Unchanged';
        counts.unchanged++;
      } else {
        classification = 'Update';
        counts.update++;
      }
    } else {
      classification = 'Conflict';
      counts.conflict++;
    }

    return { rowNumber: entry.rowNumber, slug, name, classification, targetItemId, categoryDisplay, changedFields, patchFieldData, issues };
  });

  const planId = uid('plan');
  const plan = {
    planId,
    collectionId: 'col_resources',
    collectionName: 'Resources',
    locale: 'en',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    invalidated: false,
    canImport: counts.conflict === 0 && counts.create + counts.update > 0,
    counts,
    rows: plannedRows,
    expectedSnapshots
  };
  db.plans.set(planId, plan);
  return plan;
}

export async function handleStaticSandboxApi(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};

  if (path === '/api/studio/config' && method === 'GET') {
    return {
      mode: 'sandbox',
      actor: 'portfolio-preview',
      defaultLocale: 'en',
      collections: [db.schema]
    };
  }

  if (path.startsWith('/api/studio/fixtures/') && method === 'GET') {
    const name = decodeURIComponent(path.replace('/api/studio/fixtures/', ''));
    if (!FIXTURES[name]) throw new Error('Fixture not found.');
    return { filename: name, csvText: FIXTURES[name] };
  }

  if (path === '/api/studio/parse' && method === 'POST') {
    const parsed = parseCsvBrowser(body.csvText);
    return {
      filename: body.filename || 'upload.csv',
      headers: parsed.headers,
      totalRows: parsed.rows.length,
      sampleRows: parsed.rows.slice(0, 5),
      suggestedMapping: suggestMappingsBrowser(parsed.headers, db.schema.fields),
      schema: db.schema
    };
  }

  if (path === '/api/studio/preview' && method === 'POST') {
    if (body.previousPlanId && db.plans.has(body.previousPlanId)) {
      db.plans.get(body.previousPlanId).invalidated = true;
    }
    const plan = buildPlanBrowser(body.csvText, body.mapping || {});
    return { plan };
  }

  const invMatch = path.match(/^\/api\/studio\/plans\/([^/]+)\/invalidate$/);
  if (invMatch && method === 'POST') {
    const plan = db.plans.get(decodeURIComponent(invMatch[1]));
    if (plan) plan.invalidated = true;
    return { invalidated: true };
  }

  const commitMatch = path.match(/^\/api\/studio\/plans\/([^/]+)\/commit$/);
  if (commitMatch && method === 'POST') {
    const planId = decodeURIComponent(commitMatch[1]);
    const plan = db.plans.get(planId);
    if (!plan) throw Object.assign(new Error('Plan not found.'), { code: 'PLAN_NOT_FOUND' });
    if (plan.invalidated) throw Object.assign(new Error('Preview invalidated.'), { code: 'PLAN_INVALIDATED' });
    if (db.committedPlans.has(planId)) throw Object.assign(new Error('Duplicate submission blocked.'), { code: 'DUPLICATE_SUBMISSION' });
    db.committedPlans.add(planId);

    const summary = { total: plan.rows.length, completed: 0, created: 0, updated: 0, skipped: 0, failed: 0, uncertain: 0 };
    const ledger = [];
    for (const r of plan.rows) {
      const operationId = uid('op');
      if (r.classification === 'Unchanged') {
        summary.skipped++;
        ledger.push({ operationId, rowNumber: r.rowNumber, slug: r.slug, action: 'skip', outcome: 'skipped', itemId: r.targetItemId, error: null });
      } else if (r.classification === 'Create') {
        const id = uid('item');
        db.stagedResources.push({
          id,
          cmsLocaleId: 'en',
          isArchived: false,
          isDraft: true,
          lastUpdated: new Date().toISOString(),
          fieldData: { ...r.patchFieldData }
        });
        summary.completed++;
        summary.created++;
        ledger.push({ operationId, rowNumber: r.rowNumber, slug: r.slug, action: 'create', outcome: 'completed', itemId: id, error: null });
      } else if (r.classification === 'Update') {
        const item = db.stagedResources.find((i) => i.id === r.targetItemId);
        item.isDraft = true;
        item.lastUpdated = new Date().toISOString();
        item.fieldData = { ...item.fieldData, ...r.patchFieldData };
        summary.completed++;
        summary.updated++;
        ledger.push({ operationId, rowNumber: r.rowNumber, slug: r.slug, action: 'update', outcome: 'completed', itemId: item.id, error: null });
      }
    }
    return {
      job: {
        jobId: uid('job'),
        planId,
        status: 'completed',
        completedAt: new Date().toISOString(),
        cmsDashboardUrl: 'https://webflow.com/design/sandbox-site',
        summary,
        ledger
      }
    };
  }

  if (path === '/api/studio/sandbox/state' && method === 'GET') {
    return { categories: db.categories, stagedResources: db.stagedResources, liveResources: db.liveResources };
  }

  if (path === '/api/studio/sandbox/reset' && method === 'POST') {
    db = createInitialState();
    return { reset: true };
  }

  throw new Error(`Unsupported static sandbox endpoint: ${method} ${path}`);
}
