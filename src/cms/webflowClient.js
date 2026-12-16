/**
 * Webflow Data API v2 Client.
 * Handles pagination, Retry-After throttling, staged vs live reads, and staged draft writes.
 */
export class WebflowApiError extends Error {
  constructor(message, status, code = 'WEBFLOW_API_ERROR', retryAfterMs = null) {
    super(message);
    this.name = 'WebflowApiError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export class WebflowCmsClient {
  constructor(options = {}) {
    this.token = options.token;
    this.siteId = options.siteId;
    this.baseUrl = options.baseUrl || 'https://api.webflow.com/v2';
    this.defaultLocale = options.defaultLocale || 'en';
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    if (!this.token) {
      throw new Error('WebflowCmsClient requires a server-side API token.');
    }
  }

  async request(path, options = {}) {
    const url = `${this.baseUrl}${path}`;
    const maxRetries = options.maxRetries ?? 2;
    let attempt = 0;

    while (true) {
      const response = await this.fetchImpl(url, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(options.headers || {})
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: options.signal
      });

      if (response.status === 429) {
        const retryAfterHeader = response.headers.get('Retry-After');
        const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : 2;
        const retryAfterMs = Number.isFinite(retryAfterSeconds) ? retryAfterSeconds * 1000 : 2000;
        if (attempt < maxRetries) {
          attempt++;
          await new Promise((r) => setTimeout(r, Math.min(retryAfterMs, 10000)));
          continue;
        }
        throw new WebflowApiError('Webflow API rate limit exceeded.', 429, 'RATE_LIMITED', retryAfterMs);
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new WebflowApiError(
          `Webflow API error (${response.status}): ${errorText || response.statusText}`,
          response.status,
          'WEBFLOW_HTTP_ERROR'
        );
      }

      if (response.status === 204) return null;
      return response.json();
    }
  }

  async listCollections() {
    const data = await this.request(`/sites/${encodeURIComponent(this.siteId)}/collections`);
    return data.collections || [];
  }

  async getSiteLocales() {
    try {
      const site = await this.request(`/sites/${encodeURIComponent(this.siteId)}`);
      const locales = [];
      if (site.locales?.primary) {
        locales.push({
          cmsLocaleId: site.locales.primary.cmsLocaleId || site.locales.primary.id,
          displayName: site.locales.primary.displayName || 'Primary',
          tag: site.locales.primary.tag || '',
          isPrimary: true
        });
      }
      for (const sec of site.locales?.secondary || []) {
        if (sec.enabled === false) continue;
        locales.push({
          cmsLocaleId: sec.cmsLocaleId || sec.id,
          displayName: sec.displayName || sec.tag || sec.id,
          tag: sec.tag || '',
          isPrimary: false
        });
      }
      return locales;
    } catch {
      return [];
    }
  }

  async getCollectionSchema(collectionId) {
    const col = await this.request(`/collections/${encodeURIComponent(collectionId)}`);
    return {
      id: col.id,
      displayName: col.displayName,
      singularName: col.singularName,
      slug: col.slug,
      schemaVersion: col.lastUpdated || col.id,
      fields: col.fields || []
    };
  }

  async paginateItems(endpoint, locale) {
    const items = [];
    const limit = 100;
    let offset = 0;

    while (true) {
      const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (locale && locale !== 'primary') params.set('cmsLocaleId', locale);
      const data = await this.request(`${endpoint}?${params.toString()}`);
      const batch = data.items || [];
      items.push(...batch);
      if (batch.length < limit) break;
      offset += limit;
    }
    return items;
  }

  async listStagedItems(collectionId, locale) {
    return this.paginateItems(`/collections/${encodeURIComponent(collectionId)}/items`, locale);
  }

  async listLiveItems(collectionId, locale) {
    try {
      return await this.paginateItems(`/collections/${encodeURIComponent(collectionId)}/items/live`, locale);
    } catch (err) {
      if (err.status === 404) return [];
      throw err;
    }
  }

  async getStagedItem(collectionId, itemId, locale) {
    const params = locale && locale !== 'primary' ? `?cmsLocaleId=${encodeURIComponent(locale)}` : '';
    try {
      return await this.request(`/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(itemId)}${params}`);
    } catch (err) {
      if (err.status === 404) return null;
      throw err;
    }
  }

  async createStagedItem(collectionId, locale, fieldData, options = { isDraft: true, isArchived: false }) {
    const body = {
      isArchived: Boolean(options.isArchived),
      isDraft: options.isDraft !== false,
      fieldData
    };
    if (locale && locale !== 'primary') body.cmsLocaleId = locale;
    return this.request(`/collections/${encodeURIComponent(collectionId)}/items`, {
      method: 'POST',
      body
    });
  }

  async updateStagedItem(collectionId, itemId, locale, fieldData, options = { isDraft: true, isArchived: false }) {
    const body = {
      isArchived: Boolean(options.isArchived),
      isDraft: options.isDraft !== false,
      fieldData
    };
    if (locale && locale !== 'primary') body.cmsLocaleId = locale;
    return this.request(`/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body
    });
  }

  async createStagedItemsBulk(collectionId, locale, itemsOrFieldData, options = { isDraft: true, isArchived: false }) {
    const created = [];
    for (let i = 0; i < itemsOrFieldData.length; i += 100) {
      const chunk = itemsOrFieldData.slice(i, i + 100).map((item) => {
        const hasEnvelope = item && typeof item === 'object' && 'fieldData' in item;
        const fieldData = hasEnvelope ? item.fieldData : item;
        const isDraft = hasEnvelope && item.isDraft !== undefined ? item.isDraft : options.isDraft !== false;
        const isArchived = hasEnvelope && item.isArchived !== undefined ? item.isArchived : Boolean(options.isArchived);
        const entry = {
          isArchived: Boolean(isArchived),
          isDraft: isDraft !== false,
          fieldData
        };
        if (locale && locale !== 'primary') entry.cmsLocaleId = locale;
        return entry;
      });
      const data = await this.request(`/collections/${encodeURIComponent(collectionId)}/items`, {
        method: 'POST',
        body: { items: chunk }
      });
      created.push(...(data?.items || []));
    }
    return created;
  }

  async updateStagedItemsBulk(collectionId, locale, updatesList, options = { isDraft: true, isArchived: false }) {
    const updated = [];
    for (let i = 0; i < updatesList.length; i += 100) {
      const chunk = updatesList.slice(i, i + 100).map((item) => {
        const isDraft = item.isDraft !== undefined ? item.isDraft : options.isDraft !== false;
        const isArchived = item.isArchived !== undefined ? item.isArchived : Boolean(options.isArchived);
        const entry = {
          id: item.itemId,
          isArchived: Boolean(isArchived),
          isDraft: isDraft !== false,
          fieldData: item.fieldData
        };
        if (locale && locale !== 'primary') entry.cmsLocaleId = locale;
        return entry;
      });
      const data = await this.request(`/collections/${encodeURIComponent(collectionId)}/items`, {
        method: 'PATCH',
        body: { items: chunk }
      });
      updated.push(...(data?.items || []));
    }
    return updated;
  }

  async createCollectionField(collectionId, fieldSpec) {
    const body = {
      displayName: fieldSpec.displayName,
      type: fieldSpec.type,
      isRequired: Boolean(fieldSpec.isRequired)
    };
    if (fieldSpec.helpText) body.helpText = fieldSpec.helpText;
    if (fieldSpec.metadata) body.metadata = fieldSpec.metadata;
    return this.request(`/collections/${encodeURIComponent(collectionId)}/fields`, {
      method: 'POST',
      body
    });
  }

  getCmsDashboardUrl() {
    return `https://webflow.com/dashboard/sites/${encodeURIComponent(this.siteId)}`;
  }
}
