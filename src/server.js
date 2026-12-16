import http from 'node:http';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, CsvParseError, DEFAULT_MAX_BYTES, DEFAULT_MAX_ROWS } from './csv/parser.js';
import { SandboxCmsClient } from './cms/sandboxClient.js';
import { WebflowCmsClient } from './cms/webflowClient.js';
import { buildImportPlan, suggestMappings, PlanStore } from './studio/planner.js';
import { ImportCoordinator } from './studio/importer.js';
import {
  COOKIE_SESSION,
  COOKIE_STATE,
  SESSION_MAX_AGE_SEC,
  resolveSessionKey,
  encryptPayload,
  decryptPayload,
  parseCookies,
  buildCookieHeader,
  getPublicOrigin,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchAuthorizedSites
} from './auth/webflowOAuth.js';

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
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function isPrivateOrReservedIp(ip) {
  let addr = String(ip || '').trim().toLowerCase();
  if (addr.startsWith('::ffff:')) addr = addr.slice(7);
  if (net.isIPv4(addr)) {
    const parts = addr.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(addr)) {
    return addr === '::1' || addr === '::' || addr.startsWith('fe80:') || addr.startsWith('fc') || addr.startsWith('fd');
  }
  return true;
}

function normalizeRemoteCsvUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw Object.assign(new Error('Please enter a valid HTTPS URL.'), { status: 400 });
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Only HTTPS URLs are allowed for remote CSV import.'), { status: 400 });
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw Object.assign(new Error('Local or internal hostnames are not allowed.'), { status: 400 });
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw Object.assign(new Error('Private or reserved IP addresses are not allowed.'), { status: 400 });
  }

  // Auto-rewrite Google Sheets share/edit URLs to CSV export URL (preserve /d/e/.../pub URLs as-is)
  if (host === 'docs.google.com' && !parsed.pathname.startsWith('/spreadsheets/d/e/') && !parsed.pathname.includes('/pub')) {
    const m = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (m) {
      const sheetId = m[1];
      let gid = parsed.searchParams.get('gid');
      if (!gid && parsed.hash) {
        const hm = parsed.hash.match(/gid=(\d+)/);
        if (hm) gid = hm[1];
      }
      const exportUrl = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/export`);
      exportUrl.searchParams.set('format', 'csv');
      if (gid) exportUrl.searchParams.set('gid', gid);
      return {
        url: exportUrl.toString(),
        suggestedFilename: `google-sheet-${sheetId.slice(0, 8)}.csv`
      };
    }
  }

  const base = path.basename(parsed.pathname) || 'remote-import.csv';
  const suggestedFilename = base.toLowerCase().endsWith('.csv') ? base : `${base}.csv`;
  return { url: parsed.toString(), suggestedFilename };
}

export function createStudioApp(options = {}) {
  const webflowToken = options.webflowToken ?? process.env.WEBFLOW_API_TOKEN;
  const webflowSiteId = options.webflowSiteId ?? process.env.WEBFLOW_SITE_ID;
  const mode = webflowToken && webflowSiteId ? 'webflow' : 'sandbox';

  const cmsClient =
    options.cmsClient ||
    (mode === 'webflow'
      ? new WebflowCmsClient({ token: webflowToken, siteId: webflowSiteId })
      : new SandboxCmsClient());

  const envAllowlist = (process.env.ALLOWED_COLLECTION_IDS || '').trim();
  const allowedCollections = options.allowedCollections
    ? new Set(options.allowedCollections)
    : envAllowlist && envAllowlist !== '*'
    ? new Set(envAllowlist.split(',').map((s) => s.trim()).filter(Boolean))
    : mode === 'webflow'
    ? null
    : new Set(['col_resources']);

  const defaultLocale =
    options.defaultLocale || process.env.WEBFLOW_LOCALE_ID || (mode === 'webflow' ? 'primary' : 'en');
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;

  const planStore = options.planStore || new PlanStore();
  const coordinator = options.coordinator || new ImportCoordinator();
  const jobSubscribers = new Map(); // jobId -> Set<res>
  setInterval(() => planStore.cleanupExpired(), 5 * 60 * 1000).unref();

  function emitJobEvent(jobId, eventName, data) {
    const subs = jobSubscribers.get(jobId);
    if (!subs) return;
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of subs) {
      res.write(payload);
      if (eventName === 'done' || eventName === 'job_error') {
        res.end();
      }
    }
    if (eventName === 'done' || eventName === 'job_error') {
      jobSubscribers.delete(jobId);
    }
  }

  const oauthClientId = options.oauthClientId ?? process.env.WEBFLOW_CLIENT_ID;
  const oauthClientSecret = options.oauthClientSecret ?? process.env.WEBFLOW_CLIENT_SECRET;
  const oauthConfigured = Boolean(oauthClientId && oauthClientSecret);
  const sessionKey = resolveSessionKey(options.sessionSecret ?? process.env.SESSION_SECRET);

  const requireConnect = options.requireConnect ?? process.env.REQUIRE_CONNECT === 'true';

  function getRequestContext(req) {
    const cookies = parseCookies(req.headers.cookie);
    const session = decryptPayload(cookies[COOKIE_SESSION], sessionKey);
    if (session && session.token && session.siteId && !options.cmsClient) {
      return {
        mode: 'webflow',
        authenticated: true,
        session,
        cmsClient: new WebflowCmsClient({
          token: session.token,
          siteId: session.siteId,
          fetchImpl: options.fetchImpl
        }),
        allowedCols: null,
        locale: 'primary'
      };
    }
    if (requireConnect && !options.cmsClient) {
      return {
        mode: 'disconnected',
        authenticated: false,
        session: null,
        cmsClient: null,
        allowedCols: null,
        locale: 'primary'
      };
    }
    return {
      mode,
      authenticated: mode === 'webflow',
      session: null,
      cmsClient,
      allowedCols: allowedCollections,
      locale: defaultLocale
    };
  }

  function getActor(req, ctx) {
    const headerActor = req.headers['x-studio-actor'];
    if (typeof headerActor === 'string' && headerActor.trim()) {
      return headerActor.trim();
    }
    if (ctx?.session?.sessionId) {
      return `webflow:${ctx.session.sessionId}`;
    }
    if (process.env.REQUIRE_AUTH === 'true') {
      return null;
    }
    return 'editor@portfolio-sandbox.local';
  }

  function assertAllowedCollection(collectionId, allowedCols) {
    if (!collectionId) {
      const err = new Error('Target collectionId is required.');
      err.status = 400;
      err.code = 'COLLECTION_REQUIRED';
      throw err;
    }
    if (allowedCols && !allowedCols.has(collectionId)) {
      const err = new Error(`Collection "${collectionId}" is not in the configured write allowlist.`);
      err.status = 403;
      err.code = 'COLLECTION_NOT_ALLOWED';
      throw err;
    }
  }

  async function readJsonBody(req, limitBytes = maxBytes * 2 + 1024 * 1024) {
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
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = url.pathname;
    if (pathname === '/api/index' && url.searchParams.has('__path')) {
      pathname = url.searchParams.get('__path') || '/';
      if (!pathname.startsWith('/')) pathname = `/${pathname}`;
    }

    try {
      // Redirect root to /cms-content-import-studio
      if (pathname === '/' || pathname === '/cms-content-import-studio/') {
        res.writeHead(302, { Location: '/cms-content-import-studio' });
        res.end();
        return;
      }

      // Serve Studio UI & Marketplace info pages
      const htmlPages = {
        '/cms-content-import-studio': 'index.html',
        '/privacy': 'privacy.html',
        '/terms': 'terms.html',
        '/help': 'help.html'
      };
      if (htmlPages[pathname] && req.method === 'GET') {
        const html = await fs.readFile(path.join(PUBLIC_DIR, htmlPages[pathname]));
        res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
        res.end(html);
        return;
      }

      // Serve isomorphic CSV parser module for browser-side 10,000-row parsing
      if (req.method === 'GET' && (pathname === '/csv-parser.js' || pathname === '/cms-content-import-studio/assets/csv-parser.js')) {
        const parserCode = await fs.readFile(path.join(ROOT_DIR, 'src', 'csv', 'parser.js'));
        res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'] });
        res.end(parserCode);
        return;
      }

      // Serve static assets under /cms-content-import-studio/assets/* or relative root paths
      const staticFiles = new Set(['/styles.css', '/app.js', '/favicon.png']);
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

      // Webflow OAuth callback (outside /api/studio/* so Webflow redirect URI is clean)
      if (pathname === '/api/auth/webflow/callback' && req.method === 'GET') {
        if (!oauthConfigured) {
          res.writeHead(302, { Location: '/cms-content-import-studio?auth_error=OAuth+is+not+configured' });
          res.end();
          return;
        }
        const oauthError = url.searchParams.get('error_description') || url.searchParams.get('error');
        if (oauthError) {
          res.writeHead(302, { Location: `/cms-content-import-studio?auth_error=${encodeURIComponent(oauthError)}` });
          res.end();
          return;
        }
        const code = url.searchParams.get('code');
        const stateParam = url.searchParams.get('state');
        const cookies = parseCookies(req.headers.cookie);
        const savedState = decryptPayload(cookies[COOKIE_STATE], sessionKey);
        if (!code || !stateParam || !savedState || savedState.state !== stateParam) {
          res.writeHead(302, { Location: '/cms-content-import-studio?auth_error=Invalid+OAuth+state' });
          res.end();
          return;
        }

        const origin = getPublicOrigin(req);
        const redirectUri = `${origin}/api/auth/webflow/callback`;
        const isSecure = origin.startsWith('https://');
        const accessToken = await exchangeCodeForToken({
          clientId: oauthClientId,
          clientSecret: oauthClientSecret,
          code,
          redirectUri,
          fetchImpl: options.fetchImpl
        });
        const sites = await fetchAuthorizedSites(accessToken, options.fetchImpl);
        if (sites.length === 0) {
          res.writeHead(302, { Location: '/cms-content-import-studio?auth_error=No+authorized+Webflow+sites+found' });
          res.end();
          return;
        }

        const sessionCookie = buildCookieHeader(
          COOKIE_SESSION,
          encryptPayload(
            {
              sessionId: crypto.randomBytes(8).toString('hex'),
              token: accessToken,
              siteId: sites[0].id,
              sites
            },
            sessionKey
          ),
          { maxAge: SESSION_MAX_AGE_SEC, secure: isSecure }
        );
        const clearStateCookie = buildCookieHeader(COOKIE_STATE, '', { maxAge: 0, secure: isSecure });

        res.writeHead(302, {
          Location: '/cms-content-import-studio',
          'Set-Cookie': [sessionCookie, clearStateCookie]
        });
        res.end();
        return;
      }

      // API routes
      if (pathname.startsWith('/api/studio')) {
        // OAuth initiation & session endpoints
        if (pathname === '/api/studio/auth/webflow' && req.method === 'GET') {
          if (!oauthConfigured) {
            sendJson(res, 501, {
              error: 'Webflow OAuth is not configured on the server (set WEBFLOW_CLIENT_ID and WEBFLOW_CLIENT_SECRET).',
              code: 'OAUTH_NOT_CONFIGURED'
            });
            return;
          }
          const origin = getPublicOrigin(req);
          const isSecure = origin.startsWith('https://');
          const oauthState = crypto.randomBytes(16).toString('hex');
          const stateCookie = buildCookieHeader(
            COOKIE_STATE,
            encryptPayload({ state: oauthState, ts: Date.now() }, sessionKey),
            { maxAge: 600, secure: isSecure }
          );
          const authorizeUrl = buildAuthorizeUrl({
            clientId: oauthClientId,
            redirectUri: `${origin}/api/auth/webflow/callback`,
            state: oauthState
          });
          res.writeHead(302, { Location: authorizeUrl, 'Set-Cookie': stateCookie });
          res.end();
          return;
        }

        if (pathname === '/api/studio/auth/logout' && req.method === 'POST') {
          const isSecure = getPublicOrigin(req).startsWith('https://');
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Set-Cookie': buildCookieHeader(COOKIE_SESSION, '', { maxAge: 0, secure: isSecure })
          });
          res.end(JSON.stringify({ loggedOut: true }));
          return;
        }

        if (pathname === '/api/studio/auth/token' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const token = String(body.token || '').trim();
          if (!token) {
            sendJson(res, 400, { error: 'Please enter a Webflow API token.', code: 'TOKEN_REQUIRED' });
            return;
          }
          let sites;
          try {
            sites = await fetchAuthorizedSites(token, options.fetchImpl);
          } catch (err) {
            sendJson(res, 401, { error: `Invalid Webflow API token: ${err.message}`, code: 'INVALID_TOKEN' });
            return;
          }
          if (!sites || sites.length === 0) {
            sendJson(res, 400, { error: 'No Webflow sites found for this token.', code: 'NO_SITES_FOUND' });
            return;
          }
          const isSecure = getPublicOrigin(req).startsWith('https://');
          const sessionCookie = buildCookieHeader(
            COOKIE_SESSION,
            encryptPayload(
              {
                sessionId: crypto.randomBytes(8).toString('hex'),
                token,
                siteId: sites[0].id,
                sites
              },
              sessionKey
            ),
            { maxAge: SESSION_MAX_AGE_SEC, secure: isSecure }
          );
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Set-Cookie': sessionCookie
          });
          res.end(JSON.stringify({ authenticated: true, siteId: sites[0].id, sites }));
          return;
        }

        const ctx = getRequestContext(req);
        const actor = getActor(req, ctx);
        if (!actor) {
          sendJson(res, 401, { error: 'Authentication required.', code: 'UNAUTHORIZED' });
          return;
        }

        if (pathname === '/api/studio/auth/site' && req.method === 'POST') {
          if (!ctx.session) {
            sendJson(res, 400, { error: 'No active Webflow OAuth session.', code: 'NO_OAUTH_SESSION' });
            return;
          }
          const body = await readJsonBody(req);
          const targetSite = (ctx.session.sites || []).find((s) => s.id === body.siteId);
          if (!targetSite) {
            sendJson(res, 403, { error: 'Site is not authorized in this session.', code: 'SITE_NOT_AUTHORIZED' });
            return;
          }
          const isSecure = getPublicOrigin(req).startsWith('https://');
          const updatedSession = { ...ctx.session, siteId: targetSite.id };
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Set-Cookie': buildCookieHeader(
              COOKIE_SESSION,
              encryptPayload(updatedSession, sessionKey),
              { maxAge: SESSION_MAX_AGE_SEC, secure: isSecure }
            )
          });
          res.end(JSON.stringify({ siteId: targetSite.id }));
          return;
        }

        if (pathname === '/api/studio/config' && req.method === 'GET') {
          if (ctx.mode === 'disconnected') {
            sendJson(res, 200, {
              mode: 'disconnected',
              oauthConfigured,
              authenticated: false,
              sites: [],
              actor,
              siteId: null,
              defaultLocale: ctx.locale,
              limits: { maxBytes, maxRows },
              collections: []
            });
            return;
          }
          const allCols = await ctx.cmsClient.listCollections();
          const collections = ctx.allowedCols ? allCols.filter((c) => ctx.allowedCols.has(c.id)) : allCols;
          const locales = typeof ctx.cmsClient.getSiteLocales === 'function' ? await ctx.cmsClient.getSiteLocales() : [];
          sendJson(res, 200, {
            mode: ctx.mode,
            oauthConfigured,
            authenticated: ctx.authenticated,
            sites: ctx.session?.sites || [],
            locales,
            actor,
            siteId: ctx.cmsClient.siteId || 'sandbox',
            defaultLocale: ctx.locale,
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

        if (ctx.mode === 'disconnected') {
          sendJson(res, 401, {
            error: 'No Webflow account connected. Please connect your Webflow account first.',
            code: 'NOT_CONNECTED'
          });
          return;
        }

        const schemaMatch = pathname.match(/^\/api\/studio\/collections\/([^/]+)\/schema$/);
        if (schemaMatch && req.method === 'GET') {
          const collectionId = decodeURIComponent(schemaMatch[1]);
          assertAllowedCollection(collectionId, ctx.allowedCols);
          const schema = await ctx.cmsClient.getCollectionSchema(collectionId);
          sendJson(res, 200, { schema });
          return;
        }

        const createFieldMatch = pathname.match(/^\/api\/studio\/collections\/([^/]+)\/fields$/);
        if (createFieldMatch && req.method === 'POST') {
          const collectionId = decodeURIComponent(createFieldMatch[1]);
          assertAllowedCollection(collectionId, ctx.allowedCols);
          const body = await readJsonBody(req);
          const displayName = String(body.displayName || '').trim();
          const type = String(body.type || '').trim();
          const helpText = body.helpText ? String(body.helpText).trim() : '';
          const isRequired = Boolean(body.isRequired);

          const allowedTypes = new Set([
            'PlainText', 'RichText', 'Image', 'MultiImage', 'VideoLink',
            'Link', 'Email', 'Phone', 'Number', 'DateTime',
            'Switch', 'Color', 'Option', 'Reference', 'MultiReference'
          ]);

          if (!displayName) {
            sendJson(res, 400, { error: 'Field display name is required.' });
            return;
          }
          if (!allowedTypes.has(type)) {
            sendJson(res, 400, { error: `Unsupported field type "${type}".` });
            return;
          }

          let metadata;
          if (type === 'Option') {
            const rawOpts = Array.isArray(body.metadata?.options) ? body.metadata.options : [];
            const options = rawOpts
              .map((o) => ({ name: String(o?.name ?? o ?? '').trim() }))
              .filter((o) => o.name.length > 0);
            if (options.length === 0) {
              sendJson(res, 400, { error: 'Option fields require at least one choice.' });
              return;
            }
            metadata = { options };
          } else if (type === 'Reference' || type === 'MultiReference') {
            const refCollectionId = String(body.metadata?.collectionId || '').trim();
            if (!refCollectionId) {
              sendJson(res, 400, { error: `${type} fields require a target collection.` });
              return;
            }
            metadata = { collectionId: refCollectionId };
          }

          const field = await ctx.cmsClient.createCollectionField(collectionId, {
            displayName,
            type,
            isRequired,
            helpText: helpText || undefined,
            metadata
          });
          const schema = await ctx.cmsClient.getCollectionSchema(collectionId);
          sendJson(res, 201, { field, schema });
          return;
        }

        const batchFieldsMatch = pathname.match(/^\/api\/studio\/collections\/([^/]+)\/fields\/batch$/);
        if (batchFieldsMatch && req.method === 'POST') {
          const collectionId = decodeURIComponent(batchFieldsMatch[1]);
          assertAllowedCollection(collectionId, ctx.allowedCols);
          const body = await readJsonBody(req);
          const specs = Array.isArray(body.fields) ? body.fields : [];
          if (specs.length === 0) {
            sendJson(res, 400, { error: 'Non-empty fields array is required.' });
            return;
          }

          const allowedTypes = new Set([
            'PlainText', 'RichText', 'Image', 'MultiImage', 'VideoLink',
            'Link', 'Email', 'Phone', 'Number', 'DateTime', 'Switch', 'Color'
          ]);
          const created = [];
          const failed = [];
          for (const spec of specs) {
            const displayName = String(spec?.displayName || '').trim();
            const type = String(spec?.type || 'PlainText').trim();
            if (!displayName || !allowedTypes.has(type)) {
              failed.push({
                displayName: displayName || '(blank)',
                type,
                error: !displayName ? 'Missing displayName.' : `Type "${type}" requires individual configuration.`
              });
              continue;
            }
            try {
              const f = await ctx.cmsClient.createCollectionField(collectionId, {
                displayName,
                type,
                isRequired: Boolean(spec?.isRequired),
                helpText: spec?.helpText ? String(spec.helpText).trim() : undefined
              });
              created.push({ field: f, csvCol: spec?.csvCol || displayName });
            } catch (err) {
              failed.push({ displayName, type, error: err.message });
            }
          }
          const schema = await ctx.cmsClient.getCollectionSchema(collectionId);
          sendJson(res, 200, { created, failed, schema });
          return;
        }

        const exportMatch = pathname.match(/^\/api\/studio\/collections\/([^/]+)\/export$/);
        if (exportMatch && req.method === 'GET') {
          const collectionId = decodeURIComponent(exportMatch[1]);
          assertAllowedCollection(collectionId, ctx.allowedCols);
          const schema = await ctx.cmsClient.getCollectionSchema(collectionId);
          const stagedItems = await ctx.cmsClient.listStagedItems(collectionId, ctx.locale);

          // Resolve Reference & MultiReference IDs back to slugs for round-trip CSV editing
          const refSlugMaps = new Map();
          for (const f of schema.fields) {
            if ((f.type === 'Reference' || f.type === 'MultiReference') && f.validations?.collectionId) {
              const refItems = await ctx.cmsClient.listLiveItems(f.validations.collectionId, ctx.locale).catch(() => []);
              refSlugMaps.set(
                f.slug,
                new Map(refItems.map((i) => [i.id, i.fieldData?.slug || i.id]))
              );
            }
          }

          const csvEscape = (v) => {
            const s = v === null || v === undefined ? '' : String(v);
            return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
          };

          const headers = schema.fields.map((f) => f.displayName);
          const lines = [headers.map(csvEscape).join(',')];
          for (const item of stagedItems) {
            if (item.isArchived) continue;
            const rowVals = schema.fields.map((f) => {
              let val = item.fieldData?.[f.slug] ?? '';
              if (f.type === 'Reference' && refSlugMaps.has(f.slug)) {
                val = refSlugMaps.get(f.slug).get(val) ?? val;
              } else if (f.type === 'MultiReference' && Array.isArray(val) && refSlugMaps.has(f.slug)) {
                val = val.map((id) => refSlugMaps.get(f.slug).get(id) ?? id).join(', ');
              } else if (f.type === 'Option' && f.validations?.options) {
                const opt = f.validations.options.find((o) => o.id === val);
                if (opt) val = opt.name || val;
              }
              return csvEscape(val);
            });
            lines.push(rowVals.join(','));
          }

          const csvOut = `\uFEFF${lines.join('\r\n')}\r\n`;
          const safeSlug = (schema.slug || collectionId).replace(/[^a-z0-9-_]/gi, '-');
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${safeSlug}-export.csv"`,
            'Cache-Control': 'no-store'
          });
          res.end(csvOut);
          return;
        }

        if (pathname === '/api/studio/fetch-csv' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const { url: targetUrl, suggestedFilename } = normalizeRemoteCsvUrl(body.url);
          const targetHost = new URL(targetUrl).hostname;

          if (!options.fetchImpl && !net.isIP(targetHost)) {
            const addrs = await dns.lookup(targetHost, { all: true }).catch(() => []);
            if (addrs.length === 0 || addrs.some((a) => isPrivateOrReservedIp(a.address))) {
              sendJson(res, 400, { error: 'Remote host resolved to a blocked or unreachable address.' });
              return;
            }
          }

          const fetchFn = options.fetchImpl || globalThis.fetch;
          const remoteRes = await fetchFn(targetUrl, {
            redirect: 'follow',
            signal: AbortSignal.timeout(15000)
          });
          if (!remoteRes.ok) {
            if (remoteRes.status === 401 || remoteRes.status === 403) {
              const hint =
                targetHost === 'docs.google.com'
                  ? 'This Google Sheet is private. Click Share in Google Sheets and set General access to "Anyone with the link (Viewer)", or use File → Share → Publish to web (CSV).'
                  : 'Make sure the CSV URL is publicly accessible without requiring a login.';
              sendJson(res, 400, { error: `Access denied (HTTP ${remoteRes.status}). ${hint}` });
              return;
            }
            if (remoteRes.status === 404) {
              sendJson(res, 400, { error: 'CSV file not found at that URL (HTTP 404). Check the link and try again.' });
              return;
            }
            sendJson(res, 400, { error: `Remote server returned HTTP ${remoteRes.status}.` });
            return;
          }
          const ctype = (remoteRes.headers.get('content-type') || '').toLowerCase();
          if (ctype.includes('text/html')) {
            sendJson(res, 400, {
              error:
                'The URL returned an HTML page instead of a CSV file. For Google Sheets, share as "Anyone with the link" or use File → Share → Publish to web (CSV).'
            });
            return;
          }
          const buf = Buffer.from(await remoteRes.arrayBuffer());
          if (buf.byteLength > maxBytes) {
            sendJson(res, 413, {
              error: `Remote CSV exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`
            });
            return;
          }
          const csvText = new TextDecoder('utf-8', { fatal: true }).decode(buf);
          sendJson(res, 200, { filename: suggestedFilename, csvText });
          return;
        }

        if (pathname === '/api/studio/parse' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const collectionId = body.collectionId || (ctx.allowedCols ? Array.from(ctx.allowedCols)[0] : null);
          assertAllowedCollection(collectionId, ctx.allowedCols);
          const csvBuffer = Buffer.from(body.csvText || '', 'utf8');
          const parsed = parseCsv(csvBuffer, { maxBytes, maxRows });
          const schema = await ctx.cmsClient.getCollectionSchema(collectionId);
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
          const collectionId = body.collectionId || (ctx.allowedCols ? Array.from(ctx.allowedCols)[0] : null);
          const locale = body.locale || ctx.locale;
          assertAllowedCollection(collectionId, ctx.allowedCols);

          if (body.previousPlanId) {
            planStore.invalidate(body.previousPlanId);
          }

          const csvBuffer = Buffer.from(body.csvText || '', 'utf8');
          const parsedCsv = parseCsv(csvBuffer, { maxBytes, maxRows });
          const plan = await buildImportPlan({
            cmsClient: ctx.cmsClient,
            collectionId,
            locale,
            parsedCsv,
            mapping: body.mapping || {},
            actor,
            ignoreMissingOptionalRefs: Boolean(body.ignoreMissingOptionalRefs),
            autoGenerateSlug: Boolean(body.autoGenerateSlug),
            transforms: body.transforms || {},
            rowFilter: body.rowFilter || null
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

        if (pathname === '/api/studio/preview-chunk' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const collectionId = body.collectionId || (ctx.allowedCols ? Array.from(ctx.allowedCols)[0] : null);
          const locale = body.locale || ctx.locale;
          assertAllowedCollection(collectionId, ctx.allowedCols);

          const headers = Array.isArray(body.headers) ? body.headers : [];
          const rows = Array.isArray(body.rows) ? body.rows : [];
          if (headers.length === 0 || rows.length === 0) {
            sendJson(res, 400, { error: 'headers and non-empty rows array are required.' });
            return;
          }

          const plan = await buildImportPlan({
            cmsClient: ctx.cmsClient,
            collectionId,
            locale,
            parsedCsv: { headers, rows },
            mapping: body.mapping || {},
            actor,
            ignoreMissingOptionalRefs: Boolean(body.ignoreMissingOptionalRefs),
            autoGenerateSlug: Boolean(body.autoGenerateSlug),
            transforms: body.transforms || {},
            rowFilter: body.rowFilter || null,
            externalDuplicateSlugs: body.duplicateSlugs || null
          });

          sendJson(res, 200, {
            chunk: {
              collectionId: plan.collectionId,
              collectionName: plan.collectionName,
              locale: plan.locale,
              schemaHash: plan.schemaHash,
              counts: plan.counts,
              rows: plan.rows
            }
          });
          return;
        }

        if (pathname === '/api/studio/commit-batch' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const collectionId = body.collectionId || (ctx.allowedCols ? Array.from(ctx.allowedCols)[0] : null);
          const locale = body.locale || ctx.locale;
          assertAllowedCollection(collectionId, ctx.allowedCols);

          const rows = Array.isArray(body.rows) ? body.rows : [];
          if (rows.length === 0) {
            sendJson(res, 400, { error: 'Non-empty rows array is required.' });
            return;
          }

          const wantsStream = url.searchParams.get('stream') === '1';
          if (wantsStream) {
            res.writeHead(200, {
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive'
            });
            try {
              const batch = await coordinator.executeBatchCommit({
                cmsClient: ctx.cmsClient,
                collectionId,
                locale,
                schemaHash: body.schemaHash || null,
                rows,
                actor,
                onProgress: (p) => {
                  res.write(`${JSON.stringify({ type: 'progress', ...p })}\n`);
                }
              });
              res.end(`${JSON.stringify({ type: 'done', batch })}\n`);
            } catch (streamErr) {
              res.end(`${JSON.stringify({ type: 'error', error: streamErr.message || 'Batch commit failed' })}\n`);
            }
            return;
          }

          const batch = await coordinator.executeBatchCommit({
            cmsClient: ctx.cmsClient,
            collectionId,
            locale,
            schemaHash: body.schemaHash || null,
            rows,
            actor
          });
          sendJson(res, 200, { batch });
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
            assertAllowedCollection(plan.collectionId, ctx.allowedCols);
          }
          const body = await readJsonBody(req);
          const excludedRowNumbers = Array.isArray(body.excludedRowNumbers) ? body.excludedRowNumbers : [];
          const skipConflicts = Boolean(body.skipConflicts);

          const isAsync = url.searchParams.get('async') === '1';
          if (!isAsync) {
            const job = await coordinator.executePlan({
              plan,
              cmsClient: ctx.cmsClient,
              actor,
              excludedRowNumbers,
              skipConflicts
            });
            sendJson(res, 200, { job });
            return;
          }

          // Validate preconditions synchronously before returning 202
          if (!plan) throw Object.assign(new Error('Import plan not found.'), { code: 'PLAN_NOT_FOUND', status: 404 });
          if (plan.actor !== actor) throw Object.assign(new Error('Forbidden: you do not own this import plan.'), { code: 'FORBIDDEN', status: 403 });
          if (plan.invalidated) throw Object.assign(new Error('Preview was invalidated. Generate a fresh preview.'), { code: 'PLAN_INVALIDATED', status: 409 });
          if (plan.expired || Date.now() > new Date(plan.expiresAt).getTime()) {
            throw Object.assign(new Error('Preview plan has expired. Generate a fresh preview.'), { code: 'PLAN_EXPIRED', status: 409 });
          }
          if (!skipConflicts && plan.counts.conflict > 0) throw Object.assign(new Error('Batch contains conflicts.'), { code: 'PLAN_HAS_CONFLICTS', status: 400 });
          const excludedSet = new Set(excludedRowNumbers);
          const eligibleCount = plan.rows.filter(
            (r) => (r.classification === 'Create' || r.classification === 'Update') && !excludedSet.has(r.rowNumber)
          ).length;
          if (eligibleCount === 0) throw Object.assign(new Error('Nothing to import.'), { code: 'NOTHING_TO_IMPORT', status: 400 });
          if (coordinator.activePlanLocks.has(plan.planId)) {
            throw Object.assign(new Error('Duplicate submission blocked.'), { code: 'DUPLICATE_SUBMISSION', status: 409 });
          }

          const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
          coordinator
            .executePlan({
              plan,
              cmsClient: ctx.cmsClient,
              actor,
              jobId,
              excludedRowNumbers,
              skipConflicts,
              onProgress: (j) => {
                const processed = j.summary.completed + j.summary.failed + j.summary.skipped + j.summary.uncertain;
                emitJobEvent(jobId, 'progress', {
                  jobId,
                  processed,
                  total: j.summary.total,
                  lastSlug: j.ledger[j.ledger.length - 1]?.slug || ''
                });
              }
            })
            .then((completedJob) => {
              emitJobEvent(jobId, 'done', { job: completedJob });
            })
            .catch((err) => {
              emitJobEvent(jobId, 'job_error', { error: err.message, code: err.code || 'IMPORT_ERROR' });
            });

          sendJson(res, 202, { jobId, status: 'running' });
          return;
        }

        const streamMatch = pathname.match(/^\/api\/studio\/jobs\/([^/]+)\/stream$/);
        if (streamMatch && req.method === 'GET') {
          const jobId = decodeURIComponent(streamMatch[1]);
          const job = coordinator.getJob(jobId);
          if (!job) {
            sendJson(res, 404, { error: 'Job not found.', code: 'JOB_NOT_FOUND' });
            return;
          }
          if (job.actor !== actor) {
            sendJson(res, 403, { error: 'Forbidden', code: 'FORBIDDEN' });
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive'
          });
          if (job.status !== 'running') {
            if (job.status === 'aborted') {
              res.write(`event: job_error\ndata: ${JSON.stringify({ error: job.error || 'Import aborted' })}\n\n`);
            } else {
              res.write(`event: done\ndata: ${JSON.stringify({ job })}\n\n`);
            }
            res.end();
            return;
          }
          if (!jobSubscribers.has(jobId)) jobSubscribers.set(jobId, new Set());
          jobSubscribers.get(jobId).add(res);
          req.on('close', () => {
            jobSubscribers.get(jobId)?.delete(res);
          });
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
  return { server, handleRequest, cmsClient, planStore, coordinator, mode };
}

let vercelHandler = null;
export default function handler(req, res) {
  if (!vercelHandler) {
    vercelHandler = createStudioApp().handleRequest;
  }
  return vercelHandler(req, res);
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
