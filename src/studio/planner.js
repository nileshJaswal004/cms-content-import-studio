import crypto from 'node:crypto';
import { applyColumnTransforms, slugify } from './transforms.js';

export const DEFAULT_PLAN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['new', 'edit', 'admin', 'api', 'cms', 'index', 'preview', 'draft']);

const FIELD_HEADER_ALIASES = {
  name: ['name', 'title', 'resource name', 'resource title', 'heading'],
  slug: ['slug', 'url slug', 'url-slug', 'permalink', 'handle'],
  summary: ['summary', 'description', 'excerpt', 'blurb', 'intro'],
  category: ['category', 'category slug', 'category-slug', 'categories', 'type']
};

export function suggestMappings(headers, schemaFields) {
  const mapping = {};
  const usedHeaders = new Set();

  for (const field of schemaFields) {
    const aliases = FIELD_HEADER_ALIASES[field.slug] || [field.slug.toLowerCase(), field.displayName.toLowerCase()];
    const match = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = h.trim().toLowerCase();
      return aliases.includes(norm) || norm === field.slug.toLowerCase() || norm === field.displayName.toLowerCase();
    });
    if (match) {
      mapping[field.slug] = match;
      usedHeaders.add(match);
    } else {
      mapping[field.slug] = '';
    }
  }
  return mapping;
}

export function matchesRowFilter(rowValues, rowFilter) {
  if (!rowFilter || !rowFilter.column) return true;
  const cell = String(rowValues?.[rowFilter.column] ?? '').trim().toLowerCase();
  const target = String(rowFilter.value ?? '').trim().toLowerCase();
  switch (rowFilter.operator || 'equals') {
    case 'equals':
      return cell === target;
    case 'not_equals':
      return cell !== target;
    case 'contains':
      return cell.includes(target);
    case 'not_empty':
      return cell !== '';
    case 'empty':
      return cell === '';
    default:
      return true;
  }
}

export function parsePublishState(rawVal) {
  const norm = String(rawVal ?? '').trim().toLowerCase();
  if (norm === '' || norm === 'draft') {
    return { isDraft: true, isArchived: false, label: 'Draft' };
  }
  if (norm === 'staged' || norm === 'ready' || norm === 'queued') {
    return { isDraft: false, isArchived: false, label: 'Staged' };
  }
  if (norm === 'archived' || norm === 'archive') {
    return { isDraft: true, isArchived: true, label: 'Archived' };
  }
  return {
    error: `Invalid publish state "${String(rawVal).trim()}" (allowed: Draft, Staged, Archived).`
  };
}

export function validateMapping(mapping, schemaFields, headers, options = {}) {
  const errors = [];
  const headerSet = new Set(headers);
  const usedSources = new Map();
  const autoGenerateSlug = Boolean(options.autoGenerateSlug);

  for (const field of schemaFields) {
    const sourceCol = (mapping[field.slug] || '').trim();
    if (!sourceCol) {
      if (field.isRequired) {
        if (autoGenerateSlug && field.slug === 'slug' && (mapping.name || '').trim()) {
          continue;
        }
        errors.push(`Required CMS field "${field.displayName}" (${field.slug}) must be mapped to a CSV column.`);
      }
      continue;
    }

    if (!headerSet.has(sourceCol)) {
      errors.push(`Mapped column "${sourceCol}" for field "${field.displayName}" does not exist in CSV headers.`);
      continue;
    }

    if (usedSources.has(sourceCol)) {
      const otherField = usedSources.get(sourceCol);
      errors.push(
        `CSV column "${sourceCol}" is mapped to both "${otherField}" and "${field.displayName}". Enforce one source column per mapped field.`
      );
    } else {
      usedSources.set(sourceCol, field.displayName);
    }
  }

  const pubCol = (mapping.__publishState || '').trim();
  if (pubCol) {
    if (!headerSet.has(pubCol)) {
      errors.push(`Mapped column "${pubCol}" for Publish State does not exist in CSV headers.`);
    } else if (usedSources.has(pubCol)) {
      errors.push(
        `CSV column "${pubCol}" is mapped to both "${usedSources.get(pubCol)}" and "Publish State". Enforce one source column per mapped field.`
      );
    }
  }

  return errors;
}

export function computeSchemaHash(schema) {
  const canonical = JSON.stringify({
    id: schema.id,
    schemaVersion: schema.schemaVersion,
    fields: schema.fields.map((f) => ({ slug: f.slug, type: f.type, isRequired: f.isRequired }))
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

export function computeCsvHash(parsedCsv) {
  return crypto.createHash('sha256').update(JSON.stringify(parsedCsv)).digest('hex').slice(0, 16);
}

export class PlanStore {
  constructor(ttlMs = DEFAULT_PLAN_TTL_MS) {
    this.ttlMs = ttlMs;
    this.plans = new Map();
  }

  save(plan) {
    this.plans.set(plan.planId, plan);
    return plan;
  }

  get(planId) {
    const plan = this.plans.get(planId);
    if (!plan) return null;
    if (Date.now() > new Date(plan.expiresAt).getTime()) {
      plan.expired = true;
    }
    return plan;
  }

  invalidate(planId) {
    const plan = this.plans.get(planId);
    if (plan) {
      plan.invalidated = true;
      plan.csvPayloadCleared = true;
    }
  }

  cleanupExpired() {
    const now = Date.now();
    for (const [id, plan] of this.plans.entries()) {
      if (now > new Date(plan.expiresAt).getTime()) {
        this.plans.delete(id);
      }
    }
  }
}

function hasPendingStagedChanges(stagedItem, liveItem) {
  if (!stagedItem || !liveItem) return false;
  if (stagedItem.isDraft) return true;
  if (stagedItem.lastUpdated !== liveItem.lastUpdated) return true;
  return JSON.stringify(stagedItem.fieldData) !== JSON.stringify(liveItem.fieldData);
}

/**
 * Build an authoritative server-side dry-run preview and execution plan.
 */
export async function buildImportPlan({
  cmsClient,
  collectionId,
  locale,
  parsedCsv,
  mapping,
  actor,
  ignoreMissingOptionalRefs = false,
  autoGenerateSlug = false,
  transforms = {},
  rowFilter = null,
  externalDuplicateSlugs = null,
  ttlMs = DEFAULT_PLAN_TTL_MS
}) {
  const schema = await cmsClient.getCollectionSchema(collectionId);
  const mappingErrors = validateMapping(mapping, schema.fields, parsedCsv.headers, { autoGenerateSlug });
  if (mappingErrors.length > 0) {
    const err = new Error(mappingErrors.join(' '));
    err.code = 'INVALID_MAPPING';
    err.details = mappingErrors;
    throw err;
  }

  const [stagedItems, liveItems] = await Promise.all([
    cmsClient.listStagedItems(collectionId, locale),
    cmsClient.listLiveItems(collectionId, locale)
  ]);

  // Index reference collections (e.g., Resource Categories) using live non-archived items
  const referenceIndexes = new Map();
  for (const field of schema.fields) {
    if ((field.type === 'Reference' || field.type === 'MultiReference') && field.validations?.collectionId) {
      const refCollectionId = field.validations.collectionId;
      const refLiveItems = await cmsClient.listLiveItems(refCollectionId, locale);
      const bySlug = new Map();
      const byName = new Map();
      const byId = new Map();
      const ambiguousSlugs = new Set();
      const ambiguousNames = new Set();

      for (const item of refLiveItems) {
        if (item.isArchived) continue;
        byId.set(item.id, item);
        const normSlug = String(item.fieldData?.slug || '').trim().toLowerCase();
        if (normSlug) {
          if (bySlug.has(normSlug)) {
            ambiguousSlugs.add(normSlug);
          } else {
            bySlug.set(normSlug, item);
          }
        }
        const normName = String(item.fieldData?.name || '').trim().toLowerCase();
        if (normName) {
          if (byName.has(normName)) {
            ambiguousNames.add(normName);
          } else {
            byName.set(normName, item);
          }
        }
      }
      referenceIndexes.set(field.slug, { refCollectionId, bySlug, byName, byId, ambiguousSlugs, ambiguousNames });
    }
  }

  // Index staged & live items in target collection
  const stagedBySlug = new Map();
  const stagedById = new Map();
  const ambiguousStagedSlugs = new Set();

  for (const item of stagedItems) {
    stagedById.set(item.id, item);
    const normSlug = String(item.fieldData?.slug || '').trim().toLowerCase();
    if (!normSlug) continue;
    if (stagedBySlug.has(normSlug)) {
      ambiguousStagedSlugs.add(normSlug);
    } else {
      stagedBySlug.set(normSlug, item);
    }
  }

  const liveBySlug = new Map();
  const liveById = new Map();
  for (const item of liveItems) {
    liveById.set(item.id, item);
    const normSlug = String(item.fieldData?.slug || '').trim().toLowerCase();
    if (normSlug) {
      liveBySlug.set(normSlug, item);
    }
  }

  // Apply optional conditional row filter before slug/duplicate pass
  const filteredRows = (parsedCsv.rows || []).filter((row) => matchesRowFilter(row.values, rowFilter));
  const filteredOutCount = (parsedCsv.rows || []).length - filteredRows.length;

  // First pass: normalize input slugs (or auto-generate from Name) & detect duplicates in CSV
  const slugCounts = new Map();
  const normalizedRows = filteredRows.map((row) => {
    const rawSlugVal = mapping.slug ? row.values[mapping.slug] ?? '' : '';
    const transformedSlug = applyColumnTransforms(rawSlugVal, transforms.slug);
    let normSlug = String(transformedSlug).trim().toLowerCase();
    if (!normSlug && autoGenerateSlug && mapping.name) {
      const rawNameVal = row.values[mapping.name] ?? '';
      const transformedName = applyColumnTransforms(rawNameVal, transforms.name);
      normSlug = slugify(transformedName);
    }
    if (normSlug) {
      slugCounts.set(normSlug, (slugCounts.get(normSlug) || 0) + 1);
    }
    return { rowNumber: row.rowNumber, raw: row.values, normSlug };
  });

  const plannedRows = [];
  const counts = {
    create: 0,
    update: 0,
    unchanged: 0,
    conflict: 0,
    filtered: filteredOutCount,
    total: normalizedRows.length
  };
  const expectedTargetSnapshots = {};
  const expectedRefSnapshots = {};
  const expectedStagedSlugs = Array.from(stagedBySlug.keys());
  const expectedLiveSlugs = Array.from(liveBySlug.keys());

  for (const entry of normalizedRows) {
    const issues = [];
    const slug = entry.normSlug;

    // 1. Validate slug
    if (!slug) {
      issues.push('Required field "Slug" is blank.');
    } else {
      if (!SLUG_REGEX.test(slug)) {
        issues.push(`Slug "${slug}" must be lowercase hyphenated (a-z, 0-9, and hyphens only).`);
      }
      if (RESERVED_SLUGS.has(slug)) {
        issues.push(`Slug "${slug}" is a reserved system slug.`);
      }
      const dupCount = externalDuplicateSlugs?.[slug] ?? (slugCounts.get(slug) || 0);
      if (dupCount > 1) {
        issues.push(`Duplicate input slug "${slug}" appears ${dupCount} times in this CSV.`);
      }
    }

    // 1B. Resolve optional per-row Publish State (Draft / Staged / Archived; default Draft)
    let publishState = { isDraft: true, isArchived: false, label: 'Draft' };
    if (mapping.__publishState) {
      const parsedState = parsePublishState(entry.raw[mapping.__publishState] ?? '');
      if (parsedState.error) {
        issues.push(parsedState.error);
      } else {
        publishState = parsedState;
      }
    }

    // 2. Validate & resolve other mapped fields
    const resolvedFieldData = {};
    const displayValues = {};
    let categoryDisplay = null;

    for (const field of schema.fields) {
      if (field.slug === 'slug') {
        resolvedFieldData.slug = slug;
        displayValues.slug = slug;
        continue;
      }

      const sourceCol = mapping[field.slug];
      if (!sourceCol) continue; // unmapped field

      const rawCell = entry.raw[sourceCol] ?? '';
      const rawVal = applyColumnTransforms(rawCell, transforms[field.slug]);
      const trimmedVal = String(rawVal).trim();

      if (field.type === 'Reference') {
        const refKey = trimmedVal.toLowerCase();
        if (!refKey) {
          if (field.isRequired) {
            issues.push(`Required reference field "${field.displayName}" is blank.`);
          }
          continue;
        }
        const refIdx = referenceIndexes.get(field.slug);
        if (!refIdx) {
          issues.push(`Reference index unavailable for "${field.displayName}".`);
          continue;
        }
        const slugMatched = refIdx.bySlug.get(refKey);
        const nameMatched = !slugMatched ? refIdx.byName.get(refKey) : null;
        if (refIdx.ambiguousSlugs.has(refKey) || (!slugMatched && refIdx.ambiguousNames.has(refKey))) {
          issues.push(`Reference "${refKey}" in "${field.displayName}" is ambiguous (multiple live items share this slug or name).`);
          continue;
        }
        const refItem = slugMatched || nameMatched;
        if (!refItem) {
          if (ignoreMissingOptionalRefs && !field.isRequired) {
            displayValues[field.slug] = '';
            continue;
          }
          issues.push(`Referenced ${field.displayName} "${refKey}" was not found in published non-archived items.`);
          continue;
        }
        const resolvedSlug = String(refItem.fieldData?.slug || refKey).trim().toLowerCase();
        resolvedFieldData[field.slug] = refItem.id;
        const refName = refItem.fieldData?.name || resolvedSlug;
        const formatted = `${refName} (${resolvedSlug})`;
        displayValues[field.slug] = formatted;
        if (field.slug === 'category') {
          categoryDisplay = { id: refItem.id, name: refName, slug: resolvedSlug, label: formatted };
        }
        expectedRefSnapshots[resolvedSlug] = refItem.id;
      } else if (field.type === 'MultiReference') {
        if (!trimmedVal) {
          if (field.isRequired) {
            issues.push(`Required multi-reference field "${field.displayName}" is blank.`);
          }
          resolvedFieldData[field.slug] = [];
          displayValues[field.slug] = '';
          continue;
        }
        const refIdx = referenceIndexes.get(field.slug);
        if (!refIdx) {
          issues.push(`Reference index unavailable for "${field.displayName}".`);
          continue;
        }
        const rawTokens = Array.from(
          new Set(
            trimmedVal
              .split(/[,;]/)
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean)
          )
        );
        const resolvedIds = [];
        const labels = [];
        for (const token of rawTokens) {
          const slugMatched = refIdx.bySlug.get(token);
          const nameMatched = !slugMatched ? refIdx.byName.get(token) : null;
          if (refIdx.ambiguousSlugs.has(token) || (!slugMatched && refIdx.ambiguousNames.has(token))) {
            issues.push(`Reference "${token}" in "${field.displayName}" is ambiguous.`);
          } else {
            const refItem = slugMatched || nameMatched;
            if (!refItem) {
              if (!ignoreMissingOptionalRefs || field.isRequired) {
                issues.push(`Referenced ${field.displayName} "${token}" was not found in published non-archived items.`);
              }
            } else if (!resolvedIds.includes(refItem.id)) {
              const resolvedSlug = String(refItem.fieldData?.slug || token).trim().toLowerCase();
              resolvedIds.push(refItem.id);
              labels.push(`${refItem.fieldData?.name || resolvedSlug} (${resolvedSlug})`);
              expectedRefSnapshots[resolvedSlug] = refItem.id;
            }
          }
        }
        resolvedFieldData[field.slug] = resolvedIds;
        displayValues[field.slug] = labels.join(', ');
      } else if (field.type === 'DateTime') {
        if (!trimmedVal) {
          if (field.isRequired) issues.push(`Required date field "${field.displayName}" is blank.`);
          resolvedFieldData[field.slug] = '';
          displayValues[field.slug] = '';
        } else {
          const ts = Date.parse(trimmedVal);
          if (Number.isNaN(ts)) {
            issues.push(`Date field "${field.displayName}" must be a valid date (got "${trimmedVal}").`);
          } else {
            const iso = new Date(ts).toISOString();
            resolvedFieldData[field.slug] = iso;
            displayValues[field.slug] = iso;
          }
        }
      } else if (field.type === 'Number') {
        if (!trimmedVal) {
          if (field.isRequired) issues.push(`Required number field "${field.displayName}" is blank.`);
          resolvedFieldData[field.slug] = '';
          displayValues[field.slug] = '';
        } else {
          const num = Number(trimmedVal);
          if (!Number.isFinite(num)) {
            issues.push(`Field "${field.displayName}" must be a valid number (got "${trimmedVal}").`);
          } else {
            resolvedFieldData[field.slug] = num;
            displayValues[field.slug] = String(num);
          }
        }
      } else if (field.type === 'Switch') {
        if (!trimmedVal) {
          if (field.isRequired) issues.push(`Required switch field "${field.displayName}" is blank.`);
          resolvedFieldData[field.slug] = '';
          displayValues[field.slug] = '';
        } else {
          const lower = trimmedVal.toLowerCase();
          if (['true', 'yes', '1'].includes(lower)) {
            resolvedFieldData[field.slug] = true;
            displayValues[field.slug] = 'true';
          } else if (['false', 'no', '0'].includes(lower)) {
            resolvedFieldData[field.slug] = false;
            displayValues[field.slug] = 'false';
          } else {
            issues.push(`Switch field "${field.displayName}" must be true/false, yes/no, or 1/0 (got "${trimmedVal}").`);
          }
        }
      } else if (field.type === 'Option') {
        if (!trimmedVal) {
          if (field.isRequired) issues.push(`Required option field "${field.displayName}" is blank.`);
          resolvedFieldData[field.slug] = '';
          displayValues[field.slug] = '';
        } else {
          const optionsList = field.validations?.options || [];
          const match = optionsList.find(
            (o) => o.id === trimmedVal || String(o.name || '').trim().toLowerCase() === trimmedVal.toLowerCase()
          );
          if (!match && optionsList.length > 0) {
            issues.push(`Option "${trimmedVal}" is not valid for "${field.displayName}".`);
          } else if (match) {
            resolvedFieldData[field.slug] = match.id;
            displayValues[field.slug] = match.name || match.id;
          } else {
            resolvedFieldData[field.slug] = trimmedVal;
            displayValues[field.slug] = trimmedVal;
          }
        }
      } else {
        if (!trimmedVal && field.isRequired) {
          issues.push(`Required field "${field.displayName}" is blank.`);
        } else if (trimmedVal && field.type === 'Email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedVal)) {
          issues.push(`Field "${field.displayName}" must be a valid email address.`);
        } else if (trimmedVal && field.type === 'Link' && !/^https?:\/\/\S+$/i.test(trimmedVal)) {
          issues.push(`Field "${field.displayName}" must be a valid http(s) URL.`);
        }
        resolvedFieldData[field.slug] = trimmedVal;
        displayValues[field.slug] = trimmedVal;
      }
    }

    // 3. Check target existence & collision rules
    const stagedMatch = slug ? stagedBySlug.get(slug) : null;
    const liveMatch = slug ? liveBySlug.get(slug) : null;

    if (slug && ambiguousStagedSlugs.has(slug)) {
      issues.push(`Multiple staged items in CMS share slug "${slug}".`);
    }

    // Live slug reserved by a pending staged edit on another slug
    if (!stagedMatch && liveMatch) {
      const stagedCounterpart = stagedById.get(liveMatch.id);
      const currentStagedSlug = String(stagedCounterpart?.fieldData?.slug || '').trim().toLowerCase();
      issues.push(
        `Slug "${slug}" is reserved by a live item with a pending staged slug edit (currently staged as "${currentStagedSlug}").`
      );
    }

    if (stagedMatch) {
      if (stagedMatch.isArchived) {
        issues.push(`Target item for slug "${slug}" is archived in Webflow CMS.`);
      }
    }

    // 4. Determine classification & field diffs
    let classification;
    let targetItemId = null;
    const changedFields = [];
    const patchFieldData = {};

    if (!stagedMatch && issues.length === 0) {
      classification = 'Create';
      counts.create++;
      for (const field of schema.fields) {
        if (!(field.slug in resolvedFieldData)) continue;
        const val = resolvedFieldData[field.slug];
        const isEmpty = Array.isArray(val) ? val.length === 0 : val === '';
        // On creates, blank optional summary leaves the field empty
        patchFieldData[field.slug] = val;
        if (!isEmpty) {
          changedFields.push({
            fieldSlug: field.slug,
            displayName: field.displayName,
            before: null,
            after: displayValues[field.slug] ?? val
          });
        }
      }
    } else if (stagedMatch) {
      targetItemId = stagedMatch.id;
      expectedTargetSnapshots[stagedMatch.id] = {
        lastUpdated: stagedMatch.lastUpdated,
        isArchived: stagedMatch.isArchived,
        isDraft: stagedMatch.isDraft,
        fieldData: structuredClone(stagedMatch.fieldData)
      };

      for (const field of schema.fields) {
        if (!(field.slug in resolvedFieldData)) continue;
        const nextRaw = resolvedFieldData[field.slug];
        const prevRaw = stagedMatch.fieldData?.[field.slug] ?? (field.type === 'MultiReference' ? [] : '');
        const isNextEmpty = Array.isArray(nextRaw) ? nextRaw.length === 0 : nextRaw === '';

        // On updates, a blank optional field preserves the staged value
        if (!field.isRequired && isNextEmpty) {
          continue;
        }

        const isDifferent =
          field.type === 'MultiReference'
            ? JSON.stringify(nextRaw) !== JSON.stringify(Array.isArray(prevRaw) ? prevRaw : [])
            : String(nextRaw) !== String(prevRaw);

        if (isDifferent) {
          patchFieldData[field.slug] = nextRaw;
          let beforeDisplay = Array.isArray(prevRaw) ? prevRaw.join(', ') : String(prevRaw);
          if (field.type === 'Reference') {
            const refIdx = referenceIndexes.get(field.slug);
            const prevRef = refIdx?.byId.get(prevRaw);
            if (prevRef) {
              beforeDisplay = `${prevRef.fieldData?.name || prevRaw} (${prevRef.fieldData?.slug || ''})`;
            }
          } else if (field.type === 'MultiReference' && Array.isArray(prevRaw)) {
            const refIdx = referenceIndexes.get(field.slug);
            beforeDisplay = prevRaw
              .map((id) => {
                const ref = refIdx?.byId.get(id);
                return ref ? `${ref.fieldData?.name || id} (${ref.fieldData?.slug || ''})` : id;
              })
              .join(', ');
          }
          changedFields.push({
            fieldSlug: field.slug,
            displayName: field.displayName,
            before: beforeDisplay,
            after: displayValues[field.slug] ?? nextRaw
          });
        }
      }

      if (mapping.__publishState) {
        const prevStateLabel = stagedMatch.isArchived ? 'Archived' : stagedMatch.isDraft ? 'Draft' : 'Staged';
        if (publishState.label !== prevStateLabel) {
          changedFields.push({
            fieldSlug: '__publishState',
            displayName: 'Publish State',
            before: prevStateLabel,
            after: publishState.label
          });
        }
      }

      const liveCounterpart = liveById.get(stagedMatch.id);
      if (changedFields.length > 0 && liveCounterpart && hasPendingStagedChanges(stagedMatch, liveCounterpart)) {
        issues.push(
          `Live item "${slug}" has existing staged draft changes that this import would overwrite.`
        );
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

    plannedRows.push({
      rowNumber: entry.rowNumber,
      slug,
      name: resolvedFieldData.name || entry.raw[mapping.name] || '',
      classification,
      targetItemId,
      categoryDisplay,
      changedFields,
      patchFieldData,
      publishState,
      issues
    });
  }

  const now = Date.now();
  const planId = `plan_${crypto.randomBytes(8).toString('hex')}`;
  const actionableCount = counts.create + counts.update;

  const plan = {
    planId,
    actor,
    collectionId,
    collectionName: schema.displayName,
    collectionSlug: schema.slug,
    locale,
    schemaHash: computeSchemaHash(schema),
    csvHash: computeCsvHash(parsedCsv),
    mapping: { ...mapping },
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
    invalidated: false,
    expired: false,
    canImport: counts.conflict === 0 && actionableCount > 0,
    counts,
    rows: plannedRows,
    expectedTargetSnapshots,
    expectedRefSnapshots,
    expectedStagedSlugs,
    expectedLiveSlugs
  };

  return plan;
}
