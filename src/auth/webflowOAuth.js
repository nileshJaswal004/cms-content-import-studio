import crypto from 'node:crypto';

const COOKIE_SESSION = 'wf_studio_session';
const COOKIE_STATE = 'wf_oauth_state';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days

/**
 * Derive a 32-byte AES-256-GCM key from SESSION_SECRET (or ephemeral process secret).
 */
export function resolveSessionKey(secret) {
  const raw = secret || process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  return crypto.createHash('sha256').update(String(raw)).digest();
}

export function encryptPayload(payload, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptPayload(token, key) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) cookies[name] = decodeURIComponent(val);
  }
  return cookies;
}

export function buildCookieHeader(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

export function getPublicOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

export function buildAuthorizeUrl({ clientId, redirectUri, state, scopes = ['cms:read', 'cms:write', 'sites:read'] }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: scopes.join(' '),
    state
  });
  return `https://webflow.com/oauth/authorize?${params.toString()}`;
}

export async function exchangeCodeForToken({ clientId, clientSecret, code, redirectUri, fetchImpl = globalThis.fetch }) {
  const res = await fetchImpl('https://api.webflow.com/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Webflow OAuth token exchange failed (${res.status})`);
  }
  return data.access_token;
}

export async function fetchAuthorizedSites(accessToken, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl('https://api.webflow.com/v2/sites', {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Failed to fetch authorized Webflow sites (${res.status})`);
  }
  return (data.sites || []).map((s) => ({
    id: s.id,
    displayName: s.displayName || s.shortName || s.id,
    shortName: s.shortName || ''
  }));
}

export { COOKIE_SESSION, COOKIE_STATE, SESSION_MAX_AGE_SEC };
