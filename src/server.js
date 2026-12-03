import http from 'node:http';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, CsvParseError, DEFAULT_MAX_BYTES, DEFAULT_MAX_ROWS } from './csv/parser.js';
import { SandboxCmsClient } from './cms/sandboxClient.js';
import { WebflowCmsClient } from './cms/webflowClient.js';
import { buildImportPlan, suggestMappings, PlanStore } from './studio/planner.js';
import { ImportCoordinator } from './studio/importer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const FIXTURES_DIR = path.join(ROOT_DIR, 'fixtures');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml'
};

export function createStudioApp(options = {}) {
  const webflowToken = options.webflowToken ?? process.env.WEBFLOW_API_TOKEN;
  const webflowSiteId = options.webflowSiteId ?? process.env.WEBFLOW_SITE_ID;
  const mode = webflowToken && webflowSiteId ? 'webflow' : 'sandbox';

  const cmsClient =
    options.cmsClient ||
    (mode === 'webflow'
      ? new WebflowCmsClient({ token: webflowToken, siteId: webflowSiteId })
      : new SandboxCmsClient());

  const allowedCollections = new Set(
    options.allowedCollections ||
      (process.env.ALLOWED_COLLECTION_IDS
        ? process.env.ALLOWED_COLLECTION_IDS.split(',').map((s) => s.trim()).filter(Boolean)
        : ['col_resources'])
  );

  const defaultLocale =
    options.defaultLocale || process.env.WEBFLOW_LOCALE_ID || (mode === 'webflow' ? 'primary' : 'en');
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;

  const planStore = options.planStore || new PlanStore();
  const coordinator = options.coordinator || new ImportCoordinator();

  function getActor(req) {
    const headerActor = req.headers['x-studio-actor'];
    if (typeof headerActor === 'string' && headerActor.trim()) {
      return headerActor.trim();
    }
    if (process.env.REQUIRE_AUTH === 'true') {
      return null;
    }
    return 'editor@portfolio-sandbox.local';
  }

  function assertAllowedCollection(collectionId) {
    if (!allowedCollections.has(collectionId)) {
      const err = new Error(`Collection "${collectionId}" is not in the configured write allowlist.`);
      err.status = 403;
      err.code = 'COLLECTION_NOT_ALLOWED';
      throw err;
    }
  }

  async function readJsonBody(req, limitBytes = maxBytes + 512 * 1024) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > limitBytes) {
        throw Object.assign(new Error('Request payload too large.'), { status: 413, code: 'PAYLOAD_TOO_LARGE' });
      }
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw Object.assign(new Error('Invalid JSON request body.'), { status: 400, code: 'INVALID_JSON' });
    }
  }

  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(body);
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // Redirect root to /cms-content-import-studio
      if (pathname === '/' || pathname === '/cms-content-import-studio/') {
        res.writeHead(302, { Location: '/cms-content-import-studio' });
        res.end();
        return;
      }

      // Serve Studio UI at /cms-content-import-studio
      if (pathname === '/cms-content-import-studio' && req.method === 'GET') {
        const html = await fs.readFile(path.join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
        res.end(html);
        return;
      }

      // Serve static assets under /cms-content-import-studio/assets/* or relative root paths
      const staticFiles = new Set(['/styles.css', '/app.js', '/browser-sandbox.js']);
      if (
        req.method === 'GET' &&
        (pathname.startsWith('/cms-content-import-studio/assets/') || staticFiles.has(pathname))
      ) {
        const rel = pathname.startsWith('/cms-content-import-studio/assets/')
          ? pathname.replace('/cms-content-import-studio/assets/', '')
          : pathname.slice(1);
        const safePath = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
        const fullPath = path.join(PUBLIC_DIR, safePath);
        if (!fullPath.startsWith(PUBLIC_DIR)) {
          sendJson(res, 403, { error: 'Forbidden' });
          return;
        }
        const data = await fs.readFile(fullPath);
        const ext = path.extname(fullPath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(data);
        return;
      }

      // API routes
      if (pathname.startsWith('/api/studio')) {
        const actor = getActor(req);
        if (!actor) {
          sendJson(res, 401, { error: 'Authentication required.', code: 'UNAUTHORIZED' });
          return;
        }

        if (pathname === '/api/studio/config' && req.method === 'GET') {
          const allCols = await cmsClient.listCollections();
          const collections = allCols.filter((c) => allowedCollections.has(c.id));
          sendJson(res, 200, {
            mode,
            actor,
            siteId: cmsClient.siteId || 'sandbox',
            defaultLocale,
            limits: { maxBytes, maxRows },
            collections: collections.map((c) => ({
              id: c.id,
              displayName: c.displayName,
              slug: c.slug,
              fields: c.fields
            }))
          });
          return;
        }

        const schemaMatch = pathname.match(/^\/api\/studio\/collections\/([^/]+)\/schema$/);
        if (schemaMatch && req.method === 'GET') {
          const collectionId = decodeURIComponent(schemaMatch[1]);
          assertAllowedCollection(collectionId);
          const schema = await cmsClient.getCollectionSchema(collectionId);
          sendJson(res, 200, { schema });
          return;
        }

        if (pathname === '/api/studio/parse' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const collectionId = body.collectionId || Array.from(allowedCollections)[0];
          assertAllowedCollection(collectionId);
          const csvBuffer = Buffer.from(body.csvText || '', 'utf8');
          const parsed = parseCsv(csvBuffer, { maxBytes, maxRows });
          const schema = await cmsClient.getCollectionSchema(collectionId);
          const suggestedMapping = suggestMappings(parsed.headers, schema.fields);

          sendJson(res, 200, {
            filename: body.filename || 'upload.csv',
            headers: parsed.headers,
            totalRows: parsed.rows.length,
            sampleRows: parsed.rows.slice(0, 5),
            suggestedMapping,
            schema
          });
          return;
        }

        if (pathname === '/api/studio/preview' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const collectionId = body.collectionId || Array.from(allowedCollections)[0];
          const locale = body.locale || defaultLocale;
          assertAllowedCollection(collectionId);

          if (body.previousPlanId) {
            planStore.invalidate(body.previousPlanId);
          }

          const csvBuffer = Buffer.from(body.csvText || '', 'utf8');
          const parsedCsv = parseCsv(csvBuffer, { maxBytes, maxRows });
          const plan = await buildImportPlan({
            cmsClient,
            collectionId,
            locale,
            parsedCsv,
            mapping: body.mapping || {},
            actor
          });
          planStore.save(plan);

          sendJson(res, 200, {
            plan: {
              planId: plan.planId,
              actor: plan.actor,
              collectionId: plan.collectionId,
              collectionName: plan.collectionName,
              locale: plan.locale,
              schemaHash: plan.schemaHash,
              createdAt: plan.createdAt,
              expiresAt: plan.expiresAt,
              canImport: plan.canImport,
              counts: plan.counts,
              rows: plan.rows
            }
          });
          return;
        }

        const invalidateMatch = pathname.match(/^\/api\/studio\/plans\/([^/]+)\/invalidate$/);
        if (invalidateMatch && req.method === 'POST') {
          const planId = decodeURIComponent(invalidateMatch[1]);
          const plan = planStore.get(planId);
          if (plan && plan.actor !== actor) {
            sendJson(res, 403, { error: 'Forbidden', code: 'FORBIDDEN' });
            return;
          }
          planStore.invalidate(planId);
          sendJson(res, 200, { invalidated: true, planId });
          return;
        }

        const commitMatch = pathname.match(/^\/api\/studio\/plans\/([^/]+)\/commit$/);
        if (commitMatch && req.method === 'POST') {
          const planId = decodeURIComponent(commitMatch[1]);
          const plan = planStore.get(planId);
          if (plan) {
            assertAllowedCollection(plan.collectionId);
          }
          const job = await coordinator.executePlan({ plan, cmsClient, actor });
          sendJson(res, 200, { job });
          return;
        }

        if (pathname === '/api/studio/jobs' && req.method === 'GET') {
          sendJson(res, 200, { jobs: coordinator.listJobs(actor) });
          return;
        }

        const jobMatch = pathname.match(/^\/api\/studio\/jobs\/([^/]+)$/);
        if (jobMatch && req.method === 'GET') {
          const job = coordinator.getJob(decodeURIComponent(jobMatch[1]));
          if (!job) {
            sendJson(res, 404, { error: 'Job not found.', code: 'JOB_NOT_FOUND' });
            return;
          }
          if (job.actor !== actor) {
            sendJson(res, 403, { error: 'Forbidden', code: 'FORBIDDEN' });
            return;
          }
          sendJson(res, 200, { job });
          return;
        }

        if (pathname === '/api/studio/sandbox/state' && req.method === 'GET') {
          if (mode !== 'sandbox') {
            sendJson(res, 400, { error: 'Sandbox state inspection is only available in sandbox mode.' });
            return;
          }
          const [categories, stagedResources, liveResources] = await Promise.all([
            cmsClient.listLiveItems('col_resource_categories', defaultLocale),
            cmsClient.listStagedItems('col_resources', defaultLocale),
            cmsClient.listLiveItems('col_resources', defaultLocale)
          ]);
          sendJson(res, 200, { categories, stagedResources, liveResources });
          return;
        }

        if (pathname === '/api/studio/sandbox/reset' && req.method === 'POST') {
          if (mode !== 'sandbox') {
            sendJson(res, 400, { error: 'Sandbox reset is only available in sandbox mode.' });
            return;
          }
          cmsClient.reset();
          sendJson(res, 200, { reset: true });
          return;
        }

        const fixtureMatch = pathname.match(/^\/api\/studio\/fixtures\/([^/]+)$/);
        if (fixtureMatch && req.method === 'GET') {
          const name = path.basename(decodeURIComponent(fixtureMatch[1]));
          if (!name.endsWith('.csv')) {
            sendJson(res, 400, { error: 'Invalid fixture name.' });
            return;
          }
          const csv = await fs.readFile(path.join(FIXTURES_DIR, name), 'utf8');
          sendJson(res, 200, { filename: name, csvText: csv });
          return;
        }

        sendJson(res, 404, { error: 'API endpoint not found.' });
        return;
      }

      sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof CsvParseError) {
        sendJson(res, 400, { error: err.message, code: err.code, details: err.details });
        return;
      }
      const status = err.status || 500;
      sendJson(res, status, {
        error: err.message || 'Internal server error',
        code: err.code || 'INTERNAL_ERROR',
        details: err.details
      });
    }
  }

  const server = http.createServer(handleRequest);
  return { server, cmsClient, planStore, coordinator, mode };
}

// Start server if invoked directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const envPath = path.join(ROOT_DIR, '.env');
  if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
  const port = Number(process.env.PORT || 3000);
  const { server, mode } = createStudioApp();
  server.listen(port, () => {
    console.log(`CMS Content Import Studio running at http://localhost:${port}/cms-content-import-studio (mode: ${mode})`);
  });
}
