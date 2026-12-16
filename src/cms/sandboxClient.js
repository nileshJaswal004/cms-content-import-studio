import crypto from 'node:crypto';

/**
 * In-memory Webflow CMS v2 Sandbox Adapter.
 * Models staged vs. live item separation, schema metadata, and Section 4 seed data.
 */
export class SandboxCmsClient {
  constructor(options = {}) {
    this.siteId = options.siteId || 'sandbox-site-001';
    this.defaultLocale = options.defaultLocale || 'en';
    this.reset();
  }

  reset() {
    this.collections = new Map();
    this.stagedItems = new Map();
    this.liveItems = new Map();

    // Collection 1: Resource Categories
    this.collections.set('col_resource_categories', {
      id: 'col_resource_categories',
      displayName: 'Resource Categories',
      singularName: 'Resource Category',
      slug: 'resource-categories',
      schemaVersion: 'v2-categories-1',
      fields: [
        { id: 'fld_cat_name', slug: 'name', displayName: 'Name', type: 'PlainText', isRequired: true, isEditable: true },
        { id: 'fld_cat_slug', slug: 'slug', displayName: 'Slug', type: 'PlainText', isRequired: true, isEditable: true }
      ]
    });

    // Collection 2: Resources
    this.collections.set('col_resources', {
      id: 'col_resources',
      displayName: 'Resources',
      singularName: 'Resource',
      slug: 'resources',
      schemaVersion: 'v2-resources-1',
      fields: [
        { id: 'fld_res_name', slug: 'name', displayName: 'Name', type: 'PlainText', isRequired: true, isEditable: true },
        { id: 'fld_res_slug', slug: 'slug', displayName: 'Slug', type: 'PlainText', isRequired: true, isEditable: true },
        { id: 'fld_res_summary', slug: 'summary', displayName: 'Summary', type: 'PlainText', isRequired: false, isEditable: true },
        {
          id: 'fld_res_category',
          slug: 'category',
          displayName: 'Category',
          type: 'Reference',
          isRequired: true,
          isEditable: true,
          validations: { collectionId: 'col_resource_categories' }
        }
      ]
    });

    const seedTime = '2026-11-01T10:00:00.000Z';

    const catGuides = {
      id: 'item_cat_guides',
      cmsLocaleId: this.defaultLocale,
      isArchived: false,
      isDraft: false,
      createdOn: seedTime,
      lastUpdated: seedTime,
      lastPublished: seedTime,
      fieldData: {
        name: 'Guides',
        slug: 'guides'
      }
    };

    const catReleaseNotes = {
      id: 'item_cat_release_notes',
      cmsLocaleId: this.defaultLocale,
      isArchived: false,
      isDraft: false,
      createdOn: seedTime,
      lastUpdated: seedTime,
      lastPublished: seedTime,
      fieldData: {
        name: 'Release Notes',
        slug: 'release-notes'
      }
    };

    const resGettingStarted = {
      id: 'item_res_getting_started',
      cmsLocaleId: this.defaultLocale,
      isArchived: false,
      isDraft: false,
      createdOn: seedTime,
      lastUpdated: seedTime,
      lastPublished: seedTime,
      fieldData: {
        name: 'Getting Started',
        slug: 'getting-started',
        summary: 'Original onboarding checklist.',
        category: 'item_cat_guides'
      }
    };

    this.stagedItems.set('col_resource_categories', new Map([
      [catGuides.id, structuredClone(catGuides)],
      [catReleaseNotes.id, structuredClone(catReleaseNotes)]
    ]));
    this.liveItems.set('col_resource_categories', new Map([
      [catGuides.id, structuredClone(catGuides)],
      [catReleaseNotes.id, structuredClone(catReleaseNotes)]
    ]));

    this.stagedItems.set('col_resources', new Map([
      [resGettingStarted.id, structuredClone(resGettingStarted)]
    ]));
    this.liveItems.set('col_resources', new Map([
      [resGettingStarted.id, structuredClone(resGettingStarted)]
    ]));
  }

  async listCollections() {
    return Array.from(this.collections.values()).map((c) => structuredClone(c));
  }

  async getCollectionSchema(collectionId) {
    const col = this.collections.get(collectionId);
    if (!col) {
      throw new Error(`Collection "${collectionId}" not found.`);
    }
    return structuredClone(col);
  }

  async listStagedItems(collectionId, locale = this.defaultLocale) {
    const map = this.stagedItems.get(collectionId);
    if (!map) throw new Error(`Collection "${collectionId}" not found.`);
    return Array.from(map.values())
      .filter((item) => item.cmsLocaleId === locale)
      .map((item) => structuredClone(item));
  }

  async listLiveItems(collectionId, locale = this.defaultLocale) {
    const map = this.liveItems.get(collectionId);
    if (!map) throw new Error(`Collection "${collectionId}" not found.`);
    return Array.from(map.values())
      .filter((item) => item.cmsLocaleId === locale)
      .map((item) => structuredClone(item));
  }

  async getStagedItem(collectionId, itemId, locale = this.defaultLocale) {
    const map = this.stagedItems.get(collectionId);
    if (!map) return null;
    const item = map.get(itemId);
    if (!item || item.cmsLocaleId !== locale) return null;
    return structuredClone(item);
  }

  async createStagedItem(collectionId, locale = this.defaultLocale, fieldData = {}, options = { isDraft: true, isArchived: false }) {
    const map = this.stagedItems.get(collectionId);
    if (!map) throw new Error(`Collection "${collectionId}" not found.`);

    const now = new Date().toISOString();
    const id = `item_${crypto.randomBytes(6).toString('hex')}`;
    const item = {
      id,
      cmsLocaleId: locale,
      isArchived: Boolean(options.isArchived),
      isDraft: options.isDraft !== false,
      createdOn: now,
      lastUpdated: now,
      lastPublished: null,
      fieldData: structuredClone(fieldData)
    };
    map.set(id, item);
    return structuredClone(item);
  }

  async updateStagedItem(collectionId, itemId, locale = this.defaultLocale, fieldData = {}, options = { isDraft: true, isArchived: false }) {
    const map = this.stagedItems.get(collectionId);
    if (!map) throw new Error(`Collection "${collectionId}" not found.`);
    const existing = map.get(itemId);
    if (!existing || existing.cmsLocaleId !== locale) {
      throw new Error(`Staged item "${itemId}" not found in collection "${collectionId}".`);
    }

    const updated = {
      ...existing,
      isArchived: options.isArchived !== undefined ? Boolean(options.isArchived) : existing.isArchived,
      isDraft: options.isDraft !== false,
      lastUpdated: new Date().toISOString(),
      fieldData: {
        ...existing.fieldData,
        ...structuredClone(fieldData)
      }
    };
    map.set(itemId, updated);
    return structuredClone(updated);
  }

  async createStagedItemsBulk(collectionId, locale = this.defaultLocale, itemsOrFieldData = [], options = { isDraft: true, isArchived: false }) {
    const results = [];
    for (const item of itemsOrFieldData) {
      const hasEnvelope = item && typeof item === 'object' && 'fieldData' in item;
      const fieldData = hasEnvelope ? item.fieldData : item;
      const itemOpts = hasEnvelope
        ? { isDraft: item.isDraft !== false, isArchived: Boolean(item.isArchived) }
        : options;
      results.push(await this.createStagedItem(collectionId, locale, fieldData, itemOpts));
    }
    return results;
  }

  async updateStagedItemsBulk(collectionId, locale = this.defaultLocale, updatesList = [], options = { isDraft: true, isArchived: false }) {
    const results = [];
    for (const item of updatesList) {
      const itemOpts =
        item.isDraft !== undefined || item.isArchived !== undefined
          ? { isDraft: item.isDraft !== false, isArchived: Boolean(item.isArchived) }
          : options;
      results.push(await this.updateStagedItem(collectionId, item.itemId, locale, item.fieldData, itemOpts));
    }
    return results;
  }

  async createCollectionField(collectionId, fieldSpec) {
    const col = this.collections.get(collectionId);
    if (!col) throw new Error(`Collection "${collectionId}" not found.`);

    const displayName = String(fieldSpec.displayName || '').trim();
    if (!displayName) throw new Error('Field displayName is required.');

    const baseSlug = displayName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom-field';

    let slug = baseSlug;
    let suffix = 2;
    const existingSlugs = new Set(col.fields.map((f) => f.slug));
    while (existingSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }

    const field = {
      id: `fld_${crypto.randomBytes(6).toString('hex')}`,
      slug,
      displayName,
      type: fieldSpec.type,
      isRequired: Boolean(fieldSpec.isRequired),
      isEditable: true
    };
    if (fieldSpec.helpText) field.helpText = String(fieldSpec.helpText).trim();
    if (fieldSpec.metadata?.collectionId) {
      field.validations = { collectionId: fieldSpec.metadata.collectionId };
    } else if (fieldSpec.metadata?.options) {
      field.validations = { options: fieldSpec.metadata.options };
    }

    col.fields.push(field);
    col.schemaVersion = `${col.id}-${Date.now()}`;
    return structuredClone(field);
  }

  getCmsDashboardUrl(collectionId) {
    return `https://webflow.com/design/${this.siteId}?cmsCollection=${encodeURIComponent(collectionId)}`;
  }
}
