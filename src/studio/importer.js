import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeSchemaHash } from './planner.js';

/**
 * Per-collection + locale serialization lock & durable job ledger.
 */
function isCmsPlanLimitError(err) {
  if (!err || ![400, 403, 409].includes(err.status)) return false;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('cms database allowed on your current plan') ||
    msg.includes('add cms hosting') ||
    msg.includes('maximum number of items') ||
    msg.includes('cms item limit') ||
    msg.includes('item limit')
  );
}

export class ImportCoordinator {
  constructor(options = {}) {
    this.collectionLocks = new Map(); // `${collectionId}:${locale}` -> Promise chain
    this.activePlanLocks = new Set(); // planIds currently executing or already committed
    this.jobs = new Map(); // jobId -> job record
    this.storePath = options.storePath || process.env.JOBS_STORE_PATH || null;
    this.loadStoredJobs();
  }

  loadStoredJobs() {
    if (!this.storePath) return;
    try {
      if (!fs.existsSync(this.storePath)) return;
      const list = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      if (Array.isArray(list)) {
        for (const j of list) {
          if (j?.jobId) this.jobs.set(j.jobId, j);
        }
      }
    } catch {
      // Ignore corrupt history file
    }
  }

  flushStoredJobs() {
    if (!this.storePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const recent = this.listJobs().slice(0, 100);
      fs.writeFileSync(this.storePath, JSON.stringify(recent, null, 2), 'utf8');
    } catch {
      // Ignore disk write errors
    }
  }

  async withCollectionLock(collectionId, locale, fn) {
    const key = `${collectionId}:${locale}`;
    const prev = this.collectionLocks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.collectionLocks.set(key, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.collectionLocks.get(key) === chained) {
        this.collectionLocks.delete(key);
      }
    }
  }

  listJobs(actor = null) {
    const all = Array.from(this.jobs.values()).sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
    return actor ? all.filter((j) => j.actor === actor) : all;
  }

  getJob(jobId) {
    return this.jobs.get(jobId) || null;
  }

  /**
   * Execute a reviewed import plan against staged CMS endpoints with isDraft: true.
   */
  async executePlan({ plan, cmsClient, actor, jobId: customJobId, excludedRowNumbers = [], skipConflicts = false, onProgress }) {
    const excludedSet = new Set(excludedRowNumbers);
    if (!plan) {
      throw Object.assign(new Error('Import plan not found.'), { code: 'PLAN_NOT_FOUND', status: 404 });
    }
    if (plan.actor !== actor) {
      throw Object.assign(new Error('Forbidden: you do not own this import plan.'), { code: 'FORBIDDEN', status: 403 });
    }
    if (plan.invalidated) {
      throw Object.assign(new Error('Preview was invalidated by mapping or CSV changes. Generate a fresh preview.'), {
        code: 'PLAN_INVALIDATED',
        status: 409
      });
    }
    if (plan.expired || Date.now() > new Date(plan.expiresAt).getTime()) {
      throw Object.assign(new Error('Preview plan has expired. Generate a fresh preview.'), {
        code: 'PLAN_EXPIRED',
        status: 409
      });
    }
    if (!skipConflicts && plan.counts.conflict > 0) {
      throw Object.assign(new Error('Batch contains conflicts. Resolve all conflicts before importing.'), {
        code: 'PLAN_HAS_CONFLICTS',
        status: 400
      });
    }
    const eligibleRows = plan.rows.filter(
      (r) => (r.classification === 'Create' || r.classification === 'Update') && !excludedSet.has(r.rowNumber)
    );
    if (eligibleRows.length === 0) {
      throw Object.assign(new Error('Nothing to import: no eligible non-excluded rows remain.'), {
        code: 'NOTHING_TO_IMPORT',
        status: 400
      });
    }
    if (this.activePlanLocks.has(plan.planId)) {
      throw Object.assign(new Error('Duplicate submission blocked: this plan is already running or completed.'), {
        code: 'DUPLICATE_SUBMISSION',
        status: 409
      });
    }

    this.activePlanLocks.add(plan.planId);

    const jobId = customJobId || `job_${crypto.randomBytes(6).toString('hex')}`;
    const job = {
      jobId,
      planId: plan.planId,
      actor,
      collectionId: plan.collectionId,
      collectionName: plan.collectionName,
      locale: plan.locale,
      status: 'running',
      startedAt: new Date().toISOString(),
      completedAt: null,
      cmsDashboardUrl: cmsClient.getCmsDashboardUrl(plan.collectionId),
      summary: {
        total: plan.rows.length,
        completed: 0,
        created: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        uncertain: 0
      },
      ledger: []
    };
    this.jobs.set(jobId, job);

    try {
      return await this.withCollectionLock(plan.collectionId, plan.locale, async () => {
        // Revalidate schema & CMS state before writing
        const currentSchema = await cmsClient.getCollectionSchema(plan.collectionId);
        if (computeSchemaHash(currentSchema) !== plan.schemaHash) {
          throw Object.assign(new Error('Collection schema changed since preview. Generate a fresh preview.'), {
            code: 'SCHEMA_DRIFT',
            status: 409
          });
        }

        const [currentStaged, currentLive] = await Promise.all([
          cmsClient.listStagedItems(plan.collectionId, plan.locale),
          cmsClient.listLiveItems(plan.collectionId, plan.locale)
        ]);

        const stagedById = new Map(currentStaged.map((i) => [i.id, i]));
        const stagedBySlug = new Map(
          currentStaged.map((i) => [String(i.fieldData?.slug || '').trim().toLowerCase(), i])
        );
        const liveBySlug = new Map(
          currentLive.map((i) => [String(i.fieldData?.slug || '').trim().toLowerCase(), i])
        );

        // Verify expected target snapshots have not drifted
        for (const [itemId, snap] of Object.entries(plan.expectedTargetSnapshots)) {
          const current = stagedById.get(itemId);
          if (!current || current.lastUpdated !== snap.lastUpdated || current.isArchived !== snap.isArchived) {
            throw Object.assign(
              new Error(`CMS drift detected on item "${itemId}" since preview. Generate a fresh preview.`),
              { code: 'CMS_DRIFT', status: 409 }
            );
          }
        }

        // Verify no new collisions appeared for creates
        for (const row of plan.rows) {
          if (row.classification === 'Create') {
            if (stagedBySlug.has(row.slug) || liveBySlug.has(row.slug)) {
              throw Object.assign(
                new Error(`CMS drift detected: slug "${row.slug}" is no longer free. Generate a fresh preview.`),
                { code: 'CMS_DRIFT', status: 409 }
              );
            }
          }
        }

        let haltedOnAmbiguous = false;
        let haltedOnPlanLimit = false;

        for (const row of plan.rows) {
          const operationId = `op_${crypto.randomBytes(5).toString('hex')}`;

          if (row.classification === 'Unchanged' || row.classification === 'Conflict' || excludedSet.has(row.rowNumber)) {
            job.summary.skipped++;
            const skipReason = excludedSet.has(row.rowNumber)
              ? 'Excluded by operator.'
              : row.classification === 'Conflict'
              ? 'Skipped due to conflict.'
              : null;
            job.ledger.push({
              operationId,
              rowNumber: row.rowNumber,
              slug: row.slug,
              action: 'skip',
              outcome: 'skipped',
              itemId: row.targetItemId,
              error: skipReason
            });
            onProgress?.(job);
            continue;
          }

          if (haltedOnAmbiguous) {
            job.summary.skipped++;
            job.ledger.push({
              operationId,
              rowNumber: row.rowNumber,
              slug: row.slug,
              action: row.classification.toLowerCase(),
              outcome: 'skipped',
              itemId: row.targetItemId,
              error: 'Stopped after ambiguous write result on an earlier row. Re-preview before retrying.'
            });
            onProgress?.(job);
            continue;
          }

          if (haltedOnPlanLimit && row.classification === 'Create') {
            job.summary.skipped++;
            job.ledger.push({
              operationId,
              rowNumber: row.rowNumber,
              slug: row.slug,
              action: 'create',
              outcome: 'skipped',
              itemId: row.targetItemId,
              error: 'Stopped: Webflow CMS item limit reached on your current plan.'
            });
            onProgress?.(job);
            continue;
          }

          // Per-row pre-write recheck
          if (row.classification === 'Update') {
            const latest = await cmsClient.getStagedItem(plan.collectionId, row.targetItemId, plan.locale);
            const expected = plan.expectedTargetSnapshots[row.targetItemId];
            if (!latest || (expected && latest.lastUpdated !== expected.lastUpdated)) {
              job.summary.failed++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: 'update',
                outcome: 'failed',
                itemId: row.targetItemId,
                error: 'Target item changed in CMS right before write (drift detected).'
              });
              onProgress?.(job);
              continue;
            }
          }

          try {
            if (row.classification === 'Create') {
              const rowOpts = {
                isDraft: row.publishState?.isDraft !== false,
                isArchived: Boolean(row.publishState?.isArchived)
              };
              const created = await cmsClient.createStagedItem(
                plan.collectionId,
                plan.locale,
                row.patchFieldData,
                rowOpts
              );
              job.summary.completed++;
              job.summary.created++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: 'create',
                outcome: 'completed',
                itemId: created.id,
                error: null
              });
            } else if (row.classification === 'Update') {
              const rowOpts = {
                isDraft: row.publishState?.isDraft !== false,
                isArchived: Boolean(row.publishState?.isArchived)
              };
              const updated = await cmsClient.updateStagedItem(
                plan.collectionId,
                row.targetItemId,
                plan.locale,
                row.patchFieldData,
                rowOpts
              );
              job.summary.completed++;
              job.summary.updated++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: 'update',
                outcome: 'completed',
                itemId: updated.id,
                error: null
              });
            }
          } catch (writeErr) {
            if (row.classification === 'Create' && isCmsPlanLimitError(writeErr)) {
              haltedOnPlanLimit = true;
              job.limitReached = true;
              job.limitMessage =
                'Maximum Webflow CMS items limit reached on your current site plan. Add CMS Hosting in Webflow to create more items.';
              job.summary.failed++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: 'create',
                outcome: 'failed',
                itemId: row.targetItemId,
                error: job.limitMessage
              });
              onProgress?.(job);
              continue;
            }
            // Reconcile uncertain write (timeout / 5xx / network error) by slug & item ID before retrying
            const reconciled = await reconcileUncertainWrite(cmsClient, plan.collectionId, plan.locale, row);
            if (reconciled.status === 'confirmed') {
              job.summary.completed++;
              if (row.classification === 'Create') job.summary.created++;
              else job.summary.updated++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: row.classification.toLowerCase(),
                outcome: 'completed',
                itemId: reconciled.itemId,
                error: 'Recovered via post-timeout reconciliation.'
              });
            } else if (reconciled.status === 'ambiguous') {
              haltedOnAmbiguous = true;
              job.summary.uncertain++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: row.classification.toLowerCase(),
                outcome: 'uncertain',
                itemId: row.targetItemId,
                error: `Uncertain write (${writeErr.message}). Reconciliation was ambiguous; generate a fresh preview.`
              });
            } else {
              job.summary.failed++;
              job.ledger.push({
                operationId,
                rowNumber: row.rowNumber,
                slug: row.slug,
                action: row.classification.toLowerCase(),
                outcome: 'failed',
                itemId: row.targetItemId,
                error: writeErr.message
              });
            }
          }

          onProgress?.(job);
        }

        if (job.summary.uncertain > 0) {
          job.status = 'halted_ambiguous';
        } else if (job.summary.failed > 0 && job.summary.completed > 0) {
          job.status = 'partial_failure';
        } else if (job.summary.failed > 0 && job.summary.completed === 0) {
          job.status = 'failed';
        } else {
          job.status = 'completed';
        }
        job.completedAt = new Date().toISOString();
        this.flushStoredJobs();
        return job;
      });
    } catch (err) {
      // Release plan lock if we failed pre-write validation (drift, etc.) so user can re-preview,
      // though a fresh preview will get a new planId anyway.
      job.status = 'aborted';
      job.completedAt = new Date().toISOString();
      job.error = err.message;
      this.flushStoredJobs();
      throw err;
    }
  }

  /**
   * Stateless batch commit for chunked / serverless execution (up to 100 items per Webflow Bulk API call,
   * with automatic row-by-row fallback and 409 CMS plan-limit fail-fast halting).
   */
  async executeBatchCommit({ cmsClient, collectionId, locale, schemaHash, rows = [], actor, onProgress }) {
    return this.withCollectionLock(collectionId, locale, async () => {
      if (schemaHash) {
        const currentSchema = await cmsClient.getCollectionSchema(collectionId);
        if (computeSchemaHash(currentSchema) !== schemaHash) {
          throw Object.assign(new Error('Collection schema changed since preview. Generate a fresh preview.'), {
            code: 'SCHEMA_DRIFT',
            status: 409
          });
        }
      }

      const summary = { total: rows.length, completed: 0, created: 0, updated: 0, skipped: 0, failed: 0, uncertain: 0 };
      const ledger = [];
      let limitReached = false;
      let limitMessage = null;
      const emitProgress = () => {
        if (typeof onProgress === 'function') {
          onProgress({
            completed: summary.completed,
            processed: ledger.length,
            created: summary.created,
            updated: summary.updated,
            failed: summary.failed
          });
        }
      };

      const creates = rows.filter((r) => r.classification === 'Create');
      const updates = rows.filter((r) => r.classification === 'Update');
      const others = rows.filter((r) => r.classification !== 'Create' && r.classification !== 'Update');

      for (const r of others) {
        summary.skipped++;
        ledger.push({
          operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
          rowNumber: r.rowNumber,
          slug: r.slug,
          action: 'skip',
          outcome: 'skipped',
          itemId: r.targetItemId || null,
          error: r.classification === 'Conflict' ? 'Skipped due to conflict.' : null
        });
      }

      // Process Creates in chunks of up to 100 via Webflow Bulk API
      for (let i = 0; i < creates.length; i += 100) {
        const chunk = creates.slice(i, i + 100);
        if (limitReached) {
          for (const r of chunk) {
            summary.skipped++;
            ledger.push({
              operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
              rowNumber: r.rowNumber,
              slug: r.slug,
              action: 'create',
              outcome: 'skipped',
              itemId: null,
              error: 'Stopped: Webflow CMS item limit reached on your current plan.'
            });
          }
          continue;
        }

        let remainingChunk = chunk;
        const canBulk = typeof cmsClient.createStagedItemsBulk === 'function' && chunk.length > 1;
        if (canBulk) {
          try {
            const createdItems = await cmsClient.createStagedItemsBulk(
              collectionId,
              locale,
              chunk.map((r) => ({
                fieldData: r.patchFieldData,
                isDraft: r.publishState?.isDraft !== false,
                isArchived: Boolean(r.publishState?.isArchived)
              })),
              { isDraft: true }
            );
            for (let j = 0; j < chunk.length; j++) {
              const r = chunk[j];
              const created = createdItems[j];
              summary.completed++;
              summary.created++;
              ledger.push({
                operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                rowNumber: r.rowNumber,
                slug: r.slug,
                action: 'create',
                outcome: 'completed',
                itemId: created?.id || null,
                error: null
              });
            }
            emitProgress();
            continue;
          } catch (bulkErr) {
            if (isCmsPlanLimitError(bulkErr)) {
              limitReached = true;
              limitMessage =
                'Maximum Webflow CMS items limit reached on your current site plan. Add CMS Hosting in Webflow to create more items.';

              const binaryFillCreates = async (slice) => {
                if (slice.length === 0) return { halted: false };
                if (slice.length === 1) {
                  const r = slice[0];
                  const operationId = `op_${crypto.randomBytes(5).toString('hex')}`;
                  try {
                    const created = await cmsClient.createStagedItem(collectionId, locale, r.patchFieldData, {
                      isDraft: r.publishState?.isDraft !== false,
                      isArchived: Boolean(r.publishState?.isArchived)
                    });
                    summary.completed++;
                    summary.created++;
                    ledger.push({
                      operationId,
                      rowNumber: r.rowNumber,
                      slug: r.slug,
                      action: 'create',
                      outcome: 'completed',
                      itemId: created?.id || null,
                      error: null
                    });
                    emitProgress();
                    return { halted: false };
                  } catch (singleErr) {
                    if (isCmsPlanLimitError(singleErr)) {
                      summary.failed++;
                      ledger.push({
                        operationId,
                        rowNumber: r.rowNumber,
                        slug: r.slug,
                        action: 'create',
                        outcome: 'failed',
                        itemId: null,
                        error: limitMessage
                      });
                      return { halted: true };
                    }
                    summary.failed++;
                    ledger.push({
                      operationId,
                      rowNumber: r.rowNumber,
                      slug: r.slug,
                      action: 'create',
                      outcome: 'failed',
                      itemId: null,
                      error: singleErr.message
                    });
                    return { halted: false };
                  }
                }

                const mid = Math.ceil(slice.length / 2);
                const halves = [slice.slice(0, mid), slice.slice(mid)];
                for (let hIdx = 0; hIdx < halves.length; hIdx++) {
                  const half = halves[hIdx];
                  if (half.length === 0) continue;
                  try {
                    const subCreated =
                      half.length === 1
                        ? [
                            await cmsClient.createStagedItem(collectionId, locale, half[0].patchFieldData, {
                              isDraft: half[0].publishState?.isDraft !== false,
                              isArchived: Boolean(half[0].publishState?.isArchived)
                            })
                          ]
                        : await cmsClient.createStagedItemsBulk(
                            collectionId,
                            locale,
                            half.map((r) => ({
                              fieldData: r.patchFieldData,
                              isDraft: r.publishState?.isDraft !== false,
                              isArchived: Boolean(r.publishState?.isArchived)
                            })),
                            { isDraft: true }
                          );
                    for (let j = 0; j < half.length; j++) {
                      const r = half[j];
                      const created = subCreated[j];
                      summary.completed++;
                      summary.created++;
                      ledger.push({
                        operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                        rowNumber: r.rowNumber,
                        slug: r.slug,
                        action: 'create',
                        outcome: 'completed',
                        itemId: created?.id || null,
                        error: null
                      });
                    }
                    emitProgress();
                  } catch (halfErr) {
                    if (isCmsPlanLimitError(halfErr)) {
                      if (half.length === 1) {
                        summary.failed++;
                        ledger.push({
                          operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                          rowNumber: half[0].rowNumber,
                          slug: half[0].slug,
                          action: 'create',
                          outcome: 'failed',
                          itemId: null,
                          error: limitMessage
                        });
                      } else {
                        await binaryFillCreates(half);
                      }
                      // Skip any remaining tail in this slice after hitting limit
                      const tailStart = hIdx === 0 ? mid : slice.length;
                      for (let t = tailStart; t < slice.length; t++) {
                        const r = slice[t];
                        summary.skipped++;
                        ledger.push({
                          operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                          rowNumber: r.rowNumber,
                          slug: r.slug,
                          action: 'create',
                          outcome: 'skipped',
                          itemId: null,
                          error: 'Stopped: Webflow CMS item limit reached on your current plan.'
                        });
                      }
                      return { halted: true };
                    }
                    if (half.length > 1) {
                      const subRes = await binaryFillCreates(half);
                      if (subRes?.halted) {
                        const tailStart = hIdx === 0 ? mid : slice.length;
                        for (let t = tailStart; t < slice.length; t++) {
                          const r = slice[t];
                          summary.skipped++;
                          ledger.push({
                            operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                            rowNumber: r.rowNumber,
                            slug: r.slug,
                            action: 'create',
                            outcome: 'skipped',
                            itemId: null,
                            error: 'Stopped: Webflow CMS item limit reached on your current plan.'
                          });
                        }
                        return { halted: true };
                      }
                      continue;
                    }
                    summary.failed++;
                    ledger.push({
                      operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                      rowNumber: half[0].rowNumber,
                      slug: half[0].slug,
                      action: 'create',
                      outcome: 'failed',
                      itemId: null,
                      error: halfErr.message
                    });
                  }
                }
                return { halted: false };
              };

              await binaryFillCreates(chunk);
              continue;
            }
            console.warn(`[CMS Import Studio] Bulk create fallback (${bulkErr.status || 'err'}): ${bulkErr.message}`);
            // Fall back to row-by-row only for non-plan-limit (e.g. per-row validation) errors
          }
        }

        for (const r of remainingChunk) {
          const operationId = `op_${crypto.randomBytes(5).toString('hex')}`;
          if (limitReached) {
            summary.skipped++;
            ledger.push({
              operationId,
              rowNumber: r.rowNumber,
              slug: r.slug,
              action: 'create',
              outcome: 'skipped',
              itemId: null,
              error: 'Stopped: Webflow CMS item limit reached on your current plan.'
            });
            continue;
          }
          try {
            const created = await cmsClient.createStagedItem(collectionId, locale, r.patchFieldData, {
              isDraft: r.publishState?.isDraft !== false,
              isArchived: Boolean(r.publishState?.isArchived)
            });
            summary.completed++;
            summary.created++;
            ledger.push({
              operationId,
              rowNumber: r.rowNumber,
              slug: r.slug,
              action: 'create',
              outcome: 'completed',
              itemId: created?.id || null,
              error: null
            });
            emitProgress();
          } catch (writeErr) {
            if (isCmsPlanLimitError(writeErr)) {
              limitReached = true;
              limitMessage =
                'Maximum Webflow CMS items limit reached on your current site plan. Add CMS Hosting in Webflow to create more items.';
              summary.failed++;
              ledger.push({
                operationId,
                rowNumber: r.rowNumber,
                slug: r.slug,
                action: 'create',
                outcome: 'failed',
                itemId: null,
                error: limitMessage
              });
            } else {
              summary.failed++;
              ledger.push({
                operationId,
                rowNumber: r.rowNumber,
                slug: r.slug,
                action: 'create',
                outcome: 'failed',
                itemId: null,
                error: writeErr.message
              });
            }
          }
        }
      }

      // Process Updates in chunks of up to 100 via Webflow Bulk API
      for (let i = 0; i < updates.length; i += 100) {
        const chunk = updates.slice(i, i + 100);
        const canBulk = typeof cmsClient.updateStagedItemsBulk === 'function' && chunk.length > 1;
        if (canBulk) {
          try {
            const updatedItems = await cmsClient.updateStagedItemsBulk(
              collectionId,
              locale,
              chunk.map((r) => ({
                itemId: r.targetItemId,
                fieldData: r.patchFieldData,
                isDraft: r.publishState?.isDraft !== false,
                isArchived: Boolean(r.publishState?.isArchived)
              })),
              { isDraft: true }
            );
            for (let j = 0; j < chunk.length; j++) {
              const r = chunk[j];
              const updated = updatedItems[j];
              summary.completed++;
              summary.updated++;
              ledger.push({
                operationId: `op_${crypto.randomBytes(5).toString('hex')}`,
                rowNumber: r.rowNumber,
                slug: r.slug,
                action: 'update',
                outcome: 'completed',
                itemId: updated?.id || r.targetItemId,
                error: null
              });
            }
            emitProgress();
            continue;
          } catch (bulkUpdateErr) {
            console.warn(`[CMS Import Studio] Bulk update fallback (${bulkUpdateErr.status || 'err'}): ${bulkUpdateErr.message}`);
            // Fall back to row-by-row for this chunk
          }
        }

        for (const r of chunk) {
          const operationId = `op_${crypto.randomBytes(5).toString('hex')}`;
          try {
            const updated = await cmsClient.updateStagedItem(
              collectionId,
              r.targetItemId,
              locale,
              r.patchFieldData,
              {
                isDraft: r.publishState?.isDraft !== false,
                isArchived: Boolean(r.publishState?.isArchived)
              }
            );
            summary.completed++;
            summary.updated++;
            ledger.push({
              operationId,
              rowNumber: r.rowNumber,
              slug: r.slug,
              action: 'update',
              outcome: 'completed',
              itemId: updated?.id || r.targetItemId,
              error: null
            });
          } catch (writeErr) {
            summary.failed++;
            ledger.push({
              operationId,
              rowNumber: r.rowNumber,
              slug: r.slug,
              action: 'update',
              outcome: 'failed',
              itemId: r.targetItemId,
              error: writeErr.message
            });
          }
        }
      }

      ledger.sort((a, b) => a.rowNumber - b.rowNumber);
      return {
        actor,
        collectionId,
        locale,
        cmsDashboardUrl: cmsClient.getCmsDashboardUrl(collectionId),
        limitReached,
        limitMessage,
        summary,
        ledger
      };
    });
  }
}

async function reconcileUncertainWrite(cmsClient, collectionId, locale, row) {
  try {
    if (row.targetItemId) {
      const item = await cmsClient.getStagedItem(collectionId, row.targetItemId, locale);
      if (!item) return { status: 'ambiguous', itemId: row.targetItemId };
      const allMatch = Object.entries(row.patchFieldData).every(
        ([k, v]) => String(item.fieldData?.[k] ?? '') === String(v)
      );
      return allMatch
        ? { status: 'confirmed', itemId: item.id }
        : { status: 'not_applied', itemId: item.id };
    }

    const staged = await cmsClient.listStagedItems(collectionId, locale);
    const matching = staged.filter(
      (i) => String(i.fieldData?.slug || '').trim().toLowerCase() === row.slug
    );
    if (matching.length === 0) {
      return { status: 'not_applied', itemId: null };
    }
    if (matching.length > 1) {
      return { status: 'ambiguous', itemId: null };
    }
    const found = matching[0];
    const allMatch = Object.entries(row.patchFieldData).every(
      ([k, v]) => String(found.fieldData?.[k] ?? '') === String(v)
    );
    return allMatch
      ? { status: 'confirmed', itemId: found.id }
      : { status: 'ambiguous', itemId: found.id };
  } catch {
    return { status: 'ambiguous', itemId: row.targetItemId || null };
  }
}
