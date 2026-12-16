import { parseCsv } from './csv-parser.js';

const PAGE_SIZE = 25;

const state = {
  config: null,
  collectionId: null,
  locale: 'en',
  filename: null,
  csvText: null,
  headers: [],
  parsedRows: [],
  totalRows: 0,
  sampleRows: [],
  schema: null,
  mapping: {},
  transforms: {},
  plan: null,
  filter: 'All',
  searchQuery: '',
  excludedRows: new Set(),
  skipConflicts: false,
  previewVisibleRows: [],
  previewRenderedCount: 0,
  job: null,
  resultsLedger: [],
  resultsRenderedCount: 0
};

const els = {
  ariaStatus: document.getElementById('aria-status'),
  selectSite: document.getElementById('select-site'),
  modeBadge: document.getElementById('mode-badge'),
  btnHistory: document.getElementById('btn-history'),
  connectMenu: document.getElementById('connect-menu'),
  btnConnectWebflow: document.getElementById('btn-connect-webflow'),
  btnConnectTokenMenu: document.getElementById('btn-connect-token-menu'),
  accountMenu: document.getElementById('account-menu'),
  btnSwitchOAuth: document.getElementById('btn-switch-oauth'),
  btnUseToken: document.getElementById('btn-use-token'),
  btnDisconnectWebflow: document.getElementById('btn-disconnect-webflow'),
  globalAlert: document.getElementById('global-alert'),
  globalAlertTitle: document.getElementById('global-alert-title'),
  globalAlertMsg: document.getElementById('global-alert-message'),
  globalAlertAction: document.getElementById('global-alert-action'),
  selectCollection: document.getElementById('select-collection'),
  localeSelectWrap: document.getElementById('locale-select-wrap'),
  selectLocale: document.getElementById('select-locale'),
  btnExportCollection: document.getElementById('btn-export-collection'),
  localeHelper: document.getElementById('locale-helper'),
  dropzone: document.getElementById('dropzone'),
  uploadLimitsText: document.getElementById('upload-limits-text'),
  fileInput: document.getElementById('file-input'),
  btnBrowseFile: document.getElementById('btn-browse-file'),
  panelDisconnected: document.getElementById('panel-disconnected'),
  btnConnectCta: document.getElementById('btn-connect-cta'),
  btnUseTokenCta: document.getElementById('btn-use-token-cta'),
  panelUpload: document.getElementById('panel-upload'),
  panelMap: document.getElementById('panel-map'),
  panelPreview: document.getElementById('panel-preview'),
  panelStale: document.getElementById('panel-stale'),
  panelProgress: document.getElementById('panel-progress'),
  panelResults: document.getElementById('panel-results'),
  panelHistory: document.getElementById('panel-history'),
  historyList: document.getElementById('history-list'),
  btnCloseHistory: document.getElementById('btn-close-history'),
  progressStatusText: document.getElementById('progress-status-text'),
  progressBar: document.getElementById('progress-bar'),
  progressFill: document.getElementById('progress-fill'),
  mapFileSummary: document.getElementById('map-file-summary'),
  mappingRows: document.getElementById('mapping-rows'),
  sampleTable: document.getElementById('sample-table'),
  btnChangeFile: document.getElementById('btn-change-file'),
  btnGeneratePreview: document.getElementById('btn-generate-preview'),
  mappingValidationHint: document.getElementById('mapping-validation-hint'),
  previewSubtitle: document.getElementById('preview-subtitle'),
  previewFilename: document.getElementById('preview-filename'),
  previewFileMeta: document.getElementById('preview-file-meta'),
  inputPreviewSearch: document.getElementById('input-preview-search'),
  btnShowAllFilter: document.getElementById('btn-show-all-filter'),
  previewStatusBanner: document.getElementById('preview-status-banner'),
  skipConflictsWrap: document.getElementById('skip-conflicts-wrap'),
  chkSkipConflicts: document.getElementById('chk-skip-conflicts'),
  previewScrollBox: document.getElementById('preview-scroll-box'),
  previewRowList: document.getElementById('preview-row-list'),
  previewLoadMoreWrap: document.getElementById('preview-load-more-wrap'),
  previewShowingCount: document.getElementById('preview-showing-count'),
  btnPreviewLoadMore: document.getElementById('btn-preview-load-more'),
  btnBackToMap: document.getElementById('btn-back-to-map'),
  btnCommitImport: document.getElementById('btn-commit-import'),
  btnDownloadConflicts: document.getElementById('btn-download-conflicts'),
  staleAlertTitle: document.getElementById('stale-alert-title'),
  staleAlertMessage: document.getElementById('stale-alert-message'),
  btnRegeneratePreview: document.getElementById('btn-regenerate-preview'),
  headingResults: document.getElementById('heading-results'),
  resultsMeta: document.getElementById('results-meta'),
  resultsBanner: document.getElementById('results-banner'),
  resultsBannerTitle: document.getElementById('results-banner-title'),
  resultsBannerSub: document.getElementById('results-banner-sub'),
  resultsScrollBox: document.getElementById('results-scroll-box'),
  resultsRowList: document.getElementById('results-row-list'),
  resultsLoadMoreWrap: document.getElementById('results-load-more-wrap'),
  resultsShowingCount: document.getElementById('results-showing-count'),
  btnResultsLoadMore: document.getElementById('btn-results-load-more'),
  linkWebflowCms: document.getElementById('link-webflow-cms'),
  btnDownloadAudit: document.getElementById('btn-download-audit'),
  btnReviewRemaining: document.getElementById('btn-review-remaining'),
  btnNewImport: document.getElementById('btn-new-import'),
  modalConnect: document.getElementById('modal-connect'),
  modalOAuthSection: document.getElementById('modal-oauth-section'),
  formConnectToken: document.getElementById('form-connect-token'),
  inputWebflowToken: document.getElementById('input-webflow-token'),
  connectError: document.getElementById('connect-error'),
  btnSubmitToken: document.getElementById('btn-submit-token'),
  btnCloseConnect: document.getElementById('btn-close-connect'),
  btnOpenCreateField: document.getElementById('btn-open-create-field'),
  modalCreateField: document.getElementById('modal-create-field'),
  btnCloseCreateField: document.getElementById('btn-close-create-field'),
  formCreateField: document.getElementById('form-create-field'),
  inputFieldName: document.getElementById('input-field-name'),
  selectFieldType: document.getElementById('select-field-type'),
  groupFieldOptions: document.getElementById('group-field-options'),
  inputFieldOptions: document.getElementById('input-field-options'),
  groupFieldRef: document.getElementById('group-field-ref'),
  selectFieldRefCollection: document.getElementById('select-field-ref-collection'),
  selectFieldCsvCol: document.getElementById('select-field-csv-col'),
  inputFieldHelp: document.getElementById('input-field-help'),
  inputFieldRequired: document.getElementById('input-field-required'),
  createFieldError: document.getElementById('create-field-error'),
  btnSubmitCreateField: document.getElementById('btn-submit-create-field'),
  suggestedFieldsWrap: document.getElementById('suggested-fields-wrap'),
  suggestedFieldsCount: document.getElementById('suggested-fields-count'),
  suggestedFieldsList: document.getElementById('suggested-fields-list'),
  chkSelectAllSuggested: document.getElementById('chk-select-all-suggested'),
  btnBatchCreateFields: document.getElementById('btn-batch-create-fields'),
  chkAutoSlug: document.getElementById('chk-auto-slug'),
  chkIgnoreMissingRefs: document.getElementById('chk-ignore-missing-refs'),
  modalTransforms: document.getElementById('modal-transforms'),
  btnCloseTransforms: document.getElementById('btn-close-transforms'),
  formTransforms: document.getElementById('form-transforms'),
  transformsFieldSubtitle: document.getElementById('transforms-field-subtitle'),
  tfTrim: document.getElementById('tf-trim'),
  tfMarkdownRow: document.getElementById('tf-markdown-row'),
  tfMarkdown: document.getElementById('tf-markdown'),
  tfCase: document.getElementById('tf-case'),
  tfPrefixGroup: document.getElementById('tf-prefix-group'),
  tfPrefix: document.getElementById('tf-prefix'),
  tfSuffix: document.getElementById('tf-suffix'),
  tfFind: document.getElementById('tf-find'),
  tfReplace: document.getElementById('tf-replace'),
  tfDefault: document.getElementById('tf-default'),
  tfDelimiterGroup: document.getElementById('tf-delimiter-group'),
  tfDelimiter: document.getElementById('tf-delimiter'),
  tfAdvancedDetails: document.getElementById('tf-advanced-details'),
  btnClearTransforms: document.getElementById('btn-clear-transforms'),
  inputCsvUrl: document.getElementById('input-csv-url'),
  btnFetchCsvUrl: document.getElementById('btn-fetch-csv-url'),
  filterCol: document.getElementById('filter-col'),
  filterOp: document.getElementById('filter-op'),
  filterVal: document.getElementById('filter-val'),
  modalEditRow: document.getElementById('modal-edit-row'),
  modalEditRowTitle: document.getElementById('modal-edit-row-title'),
  editRowIssues: document.getElementById('edit-row-issues'),
  btnCloseEditRow: document.getElementById('btn-close-edit-row'),
  formEditRow: document.getElementById('form-edit-row'),
  editRowFields: document.getElementById('edit-row-fields'),
  editRowError: document.getElementById('edit-row-error'),
  btnSaveEditRow: document.getElementById('btn-save-edit-row')
};

function announce(msg) {
  els.ariaStatus.textContent = msg;
}

function showAlert(title, message, variant = 'error', actionLabel = null, onAction = null) {
  els.globalAlert.hidden = false;
  els.globalAlert.className = variant === 'warn' ? 'alert alert-warn' : 'alert';
  els.globalAlertTitle.textContent = title;
  els.globalAlertMsg.textContent = message;
  if (actionLabel && onAction) {
    els.globalAlertAction.hidden = false;
    els.globalAlertAction.textContent = actionLabel;
    els.globalAlertAction.onclick = onAction;
  } else {
    els.globalAlertAction.hidden = true;
  }
  announce(`${title}: ${message}`);
}

function clearAlert() {
  els.globalAlert.hidden = true;
}

function setStep(activeStep) {
  const order = ['upload', 'map', 'preview', 'results'];
  const logicalStep =
    activeStep === 'disconnected'
      ? null
      : activeStep === 'stale'
      ? 'preview'
      : activeStep === 'progress'
      ? 'results'
      : activeStep;
  const idx = logicalStep ? order.indexOf(logicalStep) : -1;
  document.querySelectorAll('.step-item').forEach((el) => {
    const sIdx = order.indexOf(el.dataset.step);
    el.classList.toggle('active', idx >= 0 && sIdx === idx);
    el.classList.toggle('done', idx >= 0 && sIdx < idx);
  });

  els.panelDisconnected.hidden = activeStep !== 'disconnected';
  els.panelUpload.hidden = activeStep !== 'upload';
  els.panelMap.hidden = activeStep !== 'map';
  els.panelPreview.hidden = activeStep !== 'preview';
  els.panelStale.hidden = activeStep !== 'stale';
  els.panelProgress.hidden = activeStep !== 'progress';
  els.panelResults.hidden = activeStep !== 'results';
  els.panelHistory.hidden = activeStep !== 'history';
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error');
  if (authError) {
    showAlert('Webflow Authentication Error', authError);
    window.history.replaceState({}, '', window.location.pathname);
  }

  try {
    const cfg = await api('/api/studio/config');
    state.config = cfg;
    state.locale = cfg.defaultLocale;

    if (cfg.mode === 'disconnected') {
      els.modeBadge.textContent = 'Disconnected';
      els.modeBadge.className = 'badge badge-conflict';
      els.btnHistory.hidden = true;
      els.connectMenu.hidden = false;
      els.connectMenu.open = false;
      els.btnConnectWebflow.hidden = !cfg.oauthConfigured;
      els.accountMenu.hidden = true;
      els.accountMenu.open = false;
      els.selectSite.hidden = true;
      els.modalOAuthSection.hidden = !cfg.oauthConfigured;
      els.selectCollection.innerHTML = '';
      state.collectionId = null;
      state.plan = null;
      state.job = null;
      setStep('disconnected');
      return;
    }

    els.modeBadge.textContent = cfg.mode === 'webflow' ? 'Connected · Live' : 'Local Sandbox';
    els.modeBadge.className = cfg.mode === 'webflow' ? 'badge badge-create' : 'badge badge-neutral';
    els.localeHelper.textContent = `Primary locale · ${cfg.mode === 'webflow' ? 'Live' : 'Sandbox'}`;
    if (cfg.limits && els.uploadLimitsText) {
      const mb = Math.round(cfg.limits.maxBytes / (1024 * 1024));
      els.uploadLimitsText.textContent = `UTF-8 CSV · Up to ${mb} MB and ${cfg.limits.maxRows.toLocaleString()} records`;
    }
    els.btnHistory.hidden = false;

    els.connectMenu.hidden = cfg.authenticated;
    els.connectMenu.open = false;
    els.btnConnectWebflow.hidden = !cfg.oauthConfigured;
    els.accountMenu.hidden = !cfg.authenticated;
    els.accountMenu.open = false;
    els.btnSwitchOAuth.hidden = !cfg.oauthConfigured;
    els.modalOAuthSection.hidden = !cfg.oauthConfigured;

    if (cfg.authenticated && Array.isArray(cfg.sites) && cfg.sites.length > 0) {
      els.selectSite.hidden = false;
      els.selectSite.innerHTML = '';
      for (const s of cfg.sites) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.displayName;
        if (s.id === cfg.siteId) opt.selected = true;
        els.selectSite.appendChild(opt);
      }
    } else {
      els.selectSite.hidden = true;
    }

    els.selectCollection.innerHTML = '';
    for (const col of cfg.collections) {
      const opt = document.createElement('option');
      opt.value = col.id;
      opt.textContent = col.displayName;
      els.selectCollection.appendChild(opt);
    }

    if (Array.isArray(cfg.locales) && cfg.locales.length > 1) {
      els.localeSelectWrap.hidden = false;
      els.selectLocale.innerHTML = '';
      for (const loc of cfg.locales) {
        const opt = document.createElement('option');
        opt.value = loc.isPrimary ? 'primary' : loc.cmsLocaleId;
        opt.textContent = loc.isPrimary ? `${loc.displayName} (Primary)` : loc.displayName;
        els.selectLocale.appendChild(opt);
      }
      state.locale = els.selectLocale.value;
    } else {
      els.localeSelectWrap.hidden = true;
    }

    state.collectionId = cfg.collections[0]?.id || null;
    state.plan = null;
    state.job = null;
    setStep('upload');
  } catch (err) {
    showAlert('Initialization failed', err.message);
  }
}

function suggestMappingsClient(headers, schemaFields) {
  const normalizedHeaders = new Map(
    headers.map((h) => [h.trim().toLowerCase().replace(/[^a-z0-9]+/g, ''), h])
  );
  const mapping = {};
  for (const field of schemaFields || []) {
    const slugKey = String(field.slug || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    const nameKey = String(field.displayName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    const exact = normalizedHeaders.get(slugKey) || normalizedHeaders.get(nameKey);
    if (exact) mapping[field.slug] = exact;
  }
  return mapping;
}

function chunkRowsBySize(rows, maxItems = 250, maxJsonBytes = 1.5 * 1024 * 1024) {
  const chunks = [];
  let current = [];
  let currentBytes = 0;
  for (const row of rows) {
    const rowBytes = JSON.stringify(row).length;
    if (current.length > 0 && (current.length >= maxItems || currentBytes + rowBytes > maxJsonBytes)) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(row);
    currentBytes += rowBytes;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function handleCsvInput(filename, csvText) {
  clearAlert();
  els.btnBrowseFile.disabled = true;
  els.btnBrowseFile.textContent = 'Parsing CSV…';
  try {
    state.collectionId = els.selectCollection.value;
    const maxBytes = state.config?.limits?.maxBytes || 25 * 1024 * 1024;
    const maxRows = state.config?.limits?.maxRows || 10000;
    const parsed = parseCsv(csvText, { maxBytes, maxRows });
    const schemaData = await api(`/api/studio/collections/${encodeURIComponent(state.collectionId)}/schema`);
    const schema = schemaData.schema;
    const suggestedMapping = suggestMappingsClient(parsed.headers, schema?.fields);

    if (state.plan?.planId) {
      await api(`/api/studio/plans/${encodeURIComponent(state.plan.planId)}/invalidate`, { method: 'POST' }).catch(() => {});
    }
    state.plan = null;

    const parsedTotalRows = parsed.rows.length;
    state.filename = filename;
    state.csvText = csvText;
    state.headers = parsed.headers;
    state.parsedRows = parsed.rows;
    state.totalRows = parsedTotalRows;
    state.sampleRows = parsed.rows.slice(0, 5);
    state.schema = schema;
    state.mapping = loadSavedMapping(
      state.config?.siteId,
      state.collectionId,
      parsed.headers,
      suggestedMapping,
      schema?.fields
    );

    renderMappingStep(parsedTotalRows);
    setStep('map');
    announce(`Parsed ${filename} with ${parsedTotalRows} data rows.`);
  } catch (err) {
    showAlert('CSV could not be read', err.message);
  } finally {
    els.btnBrowseFile.disabled = false;
    els.btnBrowseFile.textContent = 'Browse CSV file';
  }
}

function renderMappingStep(totalRows = state.totalRows || 0) {
  els.mapFileSummary.textContent = `${state.filename} — ${totalRows} data rows, ${state.headers.length} columns`;

  els.mappingRows.innerHTML = '';
  for (const field of state.schema.fields) {
    const row = document.createElement('div');
    row.className = 'mapping-row';

    const labelDiv = document.createElement('div');
    labelDiv.innerHTML = `<strong>${escapeHtml(field.displayName)}</strong>${
      field.isRequired ? ' <span class="badge badge-conflict">Required</span>' : ' <span class="muted text-sm">(Optional)</span>'
    }<div class="muted text-sm">API slug: <code>${escapeHtml(field.slug)}</code> · ${escapeHtml(field.type)}</div>`;

    const select = document.createElement('select');
    select.className = 'input';
    select.setAttribute('aria-label', `Map CSV column for ${field.displayName}`);

    const ignoreOpt = document.createElement('option');
    ignoreOpt.value = '';
    ignoreOpt.textContent = '— Ignore / Do not map —';
    select.appendChild(ignoreOpt);

    for (const h of state.headers) {
      const opt = document.createElement('option');
      opt.value = h;
      opt.textContent = h;
      if (state.mapping[field.slug] === h) opt.selected = true;
      select.appendChild(opt);
    }

    select.addEventListener('change', async () => {
      state.mapping[field.slug] = select.value;
      validateMappingClient();
      renderSuggestedFields();
      if (state.plan) {
        await api(`/api/studio/plans/${encodeURIComponent(state.plan.planId)}/invalidate`, { method: 'POST' }).catch(() => {});
        state.plan = null;
      }
    });

    const colWrap = document.createElement('div');
    colWrap.className = 'mapping-col-controls';
    colWrap.appendChild(select);

    const rules = state.transforms[field.slug] || [];
    const tfBtn = document.createElement('button');
    tfBtn.type = 'button';
    tfBtn.className = `btn-transform${rules.length > 0 ? ' active' : ''}`;
    tfBtn.textContent = rules.length > 0 ? `Transforms (${rules.length})` : '+ Transform';
    tfBtn.addEventListener('click', () => openTransformsModal(field));
    colWrap.appendChild(tfBtn);

    row.appendChild(labelDiv);
    row.appendChild(colWrap);
    els.mappingRows.appendChild(row);
  }

  // Special Publish State mapping row (Draft / Staged / Archived; safe default: Draft)
  const pubRow = document.createElement('div');
  pubRow.className = 'mapping-row';
  const pubLabel = document.createElement('div');
  pubLabel.innerHTML =
    '<strong>Publish State</strong> <span class="muted text-sm">(Optional)</span>' +
    '<div class="muted text-sm">Allowed: <code>Draft</code>, <code>Staged</code>, <code>Archived</code> · Default: Draft</div>';
  const pubSelect = document.createElement('select');
  pubSelect.className = 'input';
  pubSelect.dataset.special = '__publishState';
  pubSelect.setAttribute('aria-label', 'Map CSV column for Publish State');
  const pubDefaultOpt = document.createElement('option');
  pubDefaultOpt.value = '';
  pubDefaultOpt.textContent = '— Default: Draft (isDraft: true) —';
  pubSelect.appendChild(pubDefaultOpt);
  for (const h of state.headers) {
    const opt = document.createElement('option');
    opt.value = h;
    opt.textContent = h;
    if (state.mapping.__publishState === h) opt.selected = true;
    pubSelect.appendChild(opt);
  }
  pubSelect.addEventListener('change', () => {
    state.mapping.__publishState = pubSelect.value;
    validateMappingClient();
    renderSuggestedFields();
  });
  pubRow.appendChild(pubLabel);
  pubRow.appendChild(pubSelect);
  els.mappingRows.appendChild(pubRow);

  if (els.filterCol) {
    const prevFilterCol = els.filterCol.value;
    els.filterCol.innerHTML = '<option value="">— All rows (no filter) —</option>';
    for (const h of state.headers) {
      const opt = document.createElement('option');
      opt.value = h;
      opt.textContent = h;
      if (h === prevFilterCol) opt.selected = true;
      els.filterCol.appendChild(opt);
    }
  }

  validateMappingClient();
  renderSuggestedFields();

  const thead = `<thead><tr><th>#</th>${state.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${state.sampleRows
    .map(
      (r) =>
        `<tr><td>${r.rowNumber}</td>${state.headers
          .map((h) => {
            const val = escapeHtml(r.values[h] ?? '');
            return `<td title="${val}">${val}</td>`;
          })
          .join('')}</tr>`
    )
    .join('')}</tbody>`;
  els.sampleTable.innerHTML = thead + tbody;
}

function validateMappingClient() {
  if (!state.schema) return true;
  const colCounts = new Map();
  for (const f of state.schema.fields) {
    const col = (state.mapping[f.slug] || '').trim();
    if (col) colCounts.set(col, (colCounts.get(col) || 0) + 1);
  }
  const pubCol = (state.mapping.__publishState || '').trim();
  if (pubCol) colCounts.set(pubCol, (colCounts.get(pubCol) || 0) + 1);

  const autoSlug = Boolean(els.chkAutoSlug?.checked && (state.mapping.name || '').trim());
  let hasDuplicate = false;
  let missingRequired = [];
  const selects = els.mappingRows.querySelectorAll('select');
  state.schema.fields.forEach((f, idx) => {
    const sel = selects[idx];
    const col = (state.mapping[f.slug] || '').trim();
    const isDup = col && (colCounts.get(col) || 0) > 1;
    const isMissing = f.isRequired && !col && !(autoSlug && f.slug === 'slug');
    if (isDup) hasDuplicate = true;
    if (isMissing) missingRequired.push(f.displayName);
    if (sel) sel.classList.toggle('input-invalid', isDup || isMissing);
  });
  const pubSel = els.mappingRows.querySelector('select[data-special="__publishState"]');
  if (pubSel) {
    const isPubDup = pubCol && (colCounts.get(pubCol) || 0) > 1;
    if (isPubDup) hasDuplicate = true;
    pubSel.classList.toggle('input-invalid', Boolean(isPubDup));
  }

  if (hasDuplicate) {
    els.mappingValidationHint.textContent = 'Each CSV column can only be mapped to one CMS field.';
    els.mappingValidationHint.style.color = 'var(--conflict-fg)';
    els.btnGeneratePreview.disabled = true;
    return false;
  }
  if (missingRequired.length > 0) {
    els.mappingValidationHint.textContent = `Map required field(s): ${missingRequired.join(', ')}.`;
    els.mappingValidationHint.style.color = 'var(--conflict-fg)';
    els.btnGeneratePreview.disabled = true;
    return false;
  }

  els.mappingValidationHint.textContent = '';
  els.btnGeneratePreview.disabled = false;
  return true;
}

function loadSavedMapping(siteId, collectionId, headers, suggested, schemaFields = []) {
  try {
    const raw = localStorage.getItem(`wf_mapping:${siteId || 'default'}:${collectionId}`);
    if (!raw) return suggested;
    const saved = JSON.parse(raw);
    const headerSet = new Set(headers);
    const validSlugs = new Set((schemaFields || []).map((f) => f.slug));
    const merged = { ...suggested };
    for (const [fieldSlug, colName] of Object.entries(saved)) {
      if (fieldSlug !== '__publishState' && validSlugs.size > 0 && !validSlugs.has(fieldSlug)) continue;
      if (colName === '' || headerSet.has(colName)) {
        merged[fieldSlug] = colName;
      }
    }
    return merged;
  } catch {
    return suggested;
  }
}

function saveMapping(siteId, collectionId, mapping) {
  try {
    localStorage.setItem(`wf_mapping:${siteId || 'default'}:${collectionId}`, JSON.stringify(mapping));
  } catch {
    // Ignore storage quota errors
  }
}

async function generatePreview() {
  clearAlert();
  els.btnGeneratePreview.disabled = true;
  els.btnGeneratePreview.textContent = 'Generating preview…';
  saveMapping(state.config?.siteId, state.collectionId, state.mapping);

  try {
    const autoGenerateSlug = Boolean(els.chkAutoSlug?.checked);
    const ignoreMissingOptionalRefs = Boolean(els.chkIgnoreMissingRefs?.checked);
    const rowFilter =
      els.filterCol?.value
        ? {
            column: els.filterCol.value,
            operator: els.filterOp?.value || 'equals',
            value: els.filterVal?.value || ''
          }
        : null;

    const matchesFilterClient = (vals) => {
      if (!rowFilter || !rowFilter.column) return true;
      const cell = String(vals?.[rowFilter.column] ?? '').trim().toLowerCase();
      const target = String(rowFilter.value ?? '').trim().toLowerCase();
      switch (rowFilter.operator) {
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
    };

    const slugCol = state.mapping?.slug || '';
    const nameCol = state.mapping?.name || '';
    const slugCounts = {};
    for (const r of state.parsedRows || []) {
      if (!matchesFilterClient(r.values)) continue;
      let s = slugCol ? String(r.values?.[slugCol] ?? '').trim().toLowerCase() : '';
      if (!s && autoGenerateSlug && nameCol) {
        s = String(r.values?.[nameCol] ?? '')
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
      }
      if (s) slugCounts[s] = (slugCounts[s] || 0) + 1;
    }
    const duplicateSlugs = {};
    for (const [s, c] of Object.entries(slugCounts)) {
      if (c > 1) duplicateSlugs[s] = c;
    }

    const chunks = chunkRowsBySize(state.parsedRows || [], 250, 1.5 * 1024 * 1024);
    const allRows = [];
    const counts = { create: 0, update: 0, unchanged: 0, conflict: 0, total: 0 };
    let schemaHash = null;
    let collectionName = '';

    for (let i = 0; i < chunks.length; i++) {
      if (chunks.length > 1) {
        els.btnGeneratePreview.textContent = `Previewing ${allRows.length}/${state.totalRows}…`;
      }
      const res = await api('/api/studio/preview-chunk', {
        method: 'POST',
        body: JSON.stringify({
          collectionId: state.collectionId,
          locale: state.locale,
          headers: state.headers,
          rows: chunks[i],
          mapping: state.mapping,
          ignoreMissingOptionalRefs,
          autoGenerateSlug,
          transforms: state.transforms || {},
          rowFilter,
          duplicateSlugs
        })
      });
      const c = res.chunk;
      schemaHash = c.schemaHash;
      collectionName = c.collectionName;
      counts.create += c.counts.create;
      counts.update += c.counts.update;
      counts.unchanged += c.counts.unchanged;
      counts.conflict += c.counts.conflict;
      counts.total += c.counts.total;
      allRows.push(...c.rows);
    }

    state.plan = {
      planId: `chunked_${Date.now()}`,
      chunkedMode: true,
      collectionId: state.collectionId,
      collectionName,
      locale: state.locale,
      schemaHash,
      canImport: counts.conflict === 0 && counts.create + counts.update > 0,
      counts,
      rows: allRows
    };
    state.filter = 'All';
    state.searchQuery = '';
    state.excludedRows = new Set();
    state.skipConflicts = false;
    els.chkSkipConflicts.checked = false;
    els.inputPreviewSearch.value = '';
    renderPreviewStep();
    setStep('preview');
    announce(
      `Preview ready: ${counts.create} creates, ${counts.update} updates, ${counts.unchanged} unchanged, ${counts.conflict} conflicts.`
    );
  } catch (err) {
    showAlert('Preview Error', err.message);
  } finally {
    els.btnGeneratePreview.disabled = false;
    els.btnGeneratePreview.textContent = 'Generate preview';
  }
}

function renderPreviewStep() {
  const plan = state.plan;
  const actionable = plan.counts.create + plan.counts.update;

  els.previewSubtitle.textContent =
    plan.counts.conflict > 0
      ? `${plan.counts.conflict} record(s) have conflicts that must be resolved before importing.`
      : actionable > 0
      ? `${actionable} record(s) are ready to import.`
      : 'All records match the current staged CMS items.';

  document.getElementById('count-create').textContent = plan.counts.create;
  document.getElementById('count-update').textContent = plan.counts.update;
  document.getElementById('count-unchanged').textContent = plan.counts.unchanged;
  document.getElementById('count-conflict').textContent = plan.counts.conflict;

  document.querySelectorAll('.stat-card').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === state.filter);
  });
  els.btnShowAllFilter.hidden = state.filter === 'All';

  els.previewFilename.textContent = state.filename || 'upload.csv';
  els.previewFileMeta.textContent = `${plan.counts.total} records · Drafts only`;

  els.skipConflictsWrap.hidden = plan.counts.conflict === 0;
  updateCommitButtonState();

  const q = state.searchQuery.trim().toLowerCase();
  state.previewVisibleRows = plan.rows.filter((r) => {
    if (state.filter !== 'All' && r.classification !== state.filter) return false;
    if (q) {
      const hay = `${r.name || ''} ${r.slug || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  state.previewRenderedCount = 0;
  els.previewRowList.innerHTML = '';
  if (state.previewVisibleRows.length === 0) {
    els.previewRowList.innerHTML = '<div class="row-card"><div class="row-card-main"><p class="row-card-title">No matching records</p><p class="row-card-detail">Try clearing your filter or search query.</p></div></div>';
    els.previewLoadMoreWrap.hidden = true;
    return;
  }
  appendPreviewPage();
}

function updateCommitButtonState() {
  const plan = state.plan;
  if (!plan) return;
  const eligible = plan.rows.filter(
    (r) => (r.classification === 'Create' || r.classification === 'Update') && !state.excludedRows.has(r.rowNumber)
  ).length;

  els.btnDownloadConflicts.hidden = plan.counts.conflict === 0;

  if (plan.counts.conflict > 0 && !state.skipConflicts) {
    els.previewStatusBanner.hidden = false;
    els.previewStatusBanner.className = 'status-banner error';
    els.previewStatusBanner.textContent = `Import disabled: resolve ${plan.counts.conflict} conflict(s) or enable "Skip conflict rows" above.`;
    els.btnCommitImport.disabled = true;
    els.btnCommitImport.textContent = 'Import drafts';
  } else if (eligible === 0) {
    els.previewStatusBanner.hidden = false;
    els.previewStatusBanner.className = 'status-banner warn';
    els.previewStatusBanner.textContent = 'Nothing to import: no eligible non-excluded rows remain.';
    els.btnCommitImport.disabled = true;
    els.btnCommitImport.textContent = 'Import drafts';
  } else {
    els.previewStatusBanner.hidden = true;
    els.btnCommitImport.disabled = false;
    els.btnCommitImport.textContent = `Import drafts (${eligible})`;
  }
}

function renderPreviewRowCard(r) {
  const badgeClass = `badge-${r.classification.toLowerCase()}`;
  const titleText = escapeHtml(r.name || r.slug || `Record ${r.rowNumber}`);
  const catLine = r.categoryDisplay ? `<p class="row-card-detail">Category: ${escapeHtml(r.categoryDisplay.name)}</p>` : '';
  const diffsHtml =
    r.changedFields.length > 0 && r.classification === 'Update'
      ? r.changedFields
          .map(
            (d) =>
              `<p class="row-card-detail">${escapeHtml(d.displayName)}: ${
                d.before !== null ? `<span class="diff-before">${escapeHtml(d.before)}</span>` : ''
              }<span class="diff-after">${escapeHtml(d.after)}</span></p>`
          )
          .join('')
      : '';
  const issuesHtml =
    r.issues.length > 0
      ? `<ul class="issue-list">${r.issues.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`
      : '';

  const isSelectable = r.classification === 'Create' || r.classification === 'Update';
  const isExcluded = state.excludedRows.has(r.rowNumber);
  const checkHtml = isSelectable
    ? `<input type="checkbox" class="row-exclude-cb" data-row="${r.rowNumber}" ${isExcluded ? '' : 'checked'} aria-label="Include row ${r.rowNumber} in import" />`
    : '';

  const editBtnHtml =
    r.classification === 'Conflict' && state.parsedRows?.some((p) => p.rowNumber === r.rowNumber)
      ? `<button type="button" class="btn btn-secondary btn-sm btn-edit-conflict" data-row="${r.rowNumber}">Edit &amp; fix</button>`
      : '';

  return `<div class="row-card ${isExcluded ? 'excluded' : ''}">
    <div class="row-card-main row-check-wrap">
      ${checkHtml}
      <div>
        <p class="row-card-title">${r.rowNumber}. ${titleText}</p>
        <p class="row-card-slug">${escapeHtml(r.slug || '(blank)')}</p>
        ${catLine}
        ${diffsHtml}
        ${issuesHtml}
      </div>
    </div>
    <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0">
      ${editBtnHtml}
      <span class="badge ${badgeClass}">${escapeHtml(r.classification)}</span>
    </div>
  </div>`;
}

function appendPreviewPage() {
  const total = state.previewVisibleRows.length;
  if (state.previewRenderedCount >= total) {
    els.previewLoadMoreWrap.hidden = true;
    return;
  }
  const nextEnd = Math.min(state.previewRenderedCount + PAGE_SIZE, total);
  const slice = state.previewVisibleRows.slice(state.previewRenderedCount, nextEnd);
  els.previewRowList.insertAdjacentHTML('beforeend', slice.map(renderPreviewRowCard).join(''));
  state.previewRenderedCount = nextEnd;

  const remaining = total - nextEnd;
  if (remaining > 0) {
    els.previewLoadMoreWrap.hidden = false;
    els.previewShowingCount.textContent = `Showing ${nextEnd} of ${total} records`;
    els.btnPreviewLoadMore.textContent = `Load ${Math.min(PAGE_SIZE, remaining)} more`;
  } else {
    els.previewLoadMoreWrap.hidden = true;
  }
}

function showStalePreviewState(title = 'Preview expired', message = 'Review the refreshed plan to confirm that the destination values still match your intended changes.') {
  clearAlert();
  els.staleAlertTitle.textContent = title;
  els.staleAlertMessage.textContent = message;
  setStep('stale');
  announce(`${title}. Regenerate preview to continue.`);
}

async function commitImport() {
  if (!state.plan) return;
  clearAlert();
  els.btnCommitImport.disabled = true;

  const totalToProcess = state.plan.counts.total;
  els.progressStatusText.textContent = `Starting staged import (${totalToProcess} records). The published site continues serving its existing content.`;
  els.progressFill.style.width = '10%';
  els.progressBar.setAttribute('aria-valuenow', '10');
  setStep('progress');
  announce(`Importing ${totalToProcess} records.`);

  try {
    if (state.plan.chunkedMode) {
      const skippedLedger = [];
      const eligible = [];
      for (const r of state.plan.rows) {
        const isSkipped =
          r.classification === 'Unchanged' ||
          r.classification === 'Conflict' ||
          state.excludedRows.has(r.rowNumber);
        if (isSkipped) {
          skippedLedger.push({
            operationId: `skip_${r.rowNumber}`,
            rowNumber: r.rowNumber,
            slug: r.slug,
            action: 'skip',
            outcome: 'skipped',
            itemId: r.targetItemId || null,
            error: state.excludedRows.has(r.rowNumber)
              ? 'Excluded by operator.'
              : r.classification === 'Conflict'
              ? 'Skipped due to conflict.'
              : null
          });
        } else {
          eligible.push(r);
        }
      }

      const batches = chunkRowsBySize(eligible, 100, 1.5 * 1024 * 1024);
      const summary = {
        total: state.plan.counts.total,
        completed: 0,
        created: 0,
        updated: 0,
        skipped: skippedLedger.length,
        failed: 0,
        uncertain: 0
      };
      const allLedger = [...skippedLedger];
      let limitReached = false;
      let limitMessage = null;
      let cmsDashboardUrl = '#';
      let processedEligible = 0;

      for (let i = 0; i < batches.length; i++) {
        const batchRows = batches[i];
        if (limitReached) {
          const nonCreates = batchRows.filter((r) => r.classification !== 'Create');
          for (const r of batchRows.filter((r) => r.classification === 'Create')) {
            summary.skipped++;
            allLedger.push({
              operationId: `skip_${r.rowNumber}`,
              rowNumber: r.rowNumber,
              slug: r.slug,
              action: 'create',
              outcome: 'skipped',
              itemId: null,
              error: 'Stopped: Webflow CMS item limit reached on your current plan.'
            });
          }
          if (nonCreates.length === 0) {
            processedEligible += batchRows.length;
            continue;
          }
        }

        const payloadRows = limitReached
          ? batchRows.filter((r) => r.classification !== 'Create')
          : batchRows;

        const res = await api('/api/studio/commit-batch', {
          method: 'POST',
          body: JSON.stringify({
            collectionId: state.plan.collectionId,
            locale: state.plan.locale,
            schemaHash: state.plan.schemaHash,
            rows: payloadRows
          })
        });
        const b = res.batch;
        cmsDashboardUrl = b.cmsDashboardUrl || cmsDashboardUrl;
        summary.completed += b.summary.completed;
        summary.created += b.summary.created;
        summary.updated += b.summary.updated;
        summary.skipped += b.summary.skipped;
        summary.failed += b.summary.failed;
        summary.uncertain += b.summary.uncertain;
        allLedger.push(...b.ledger);
        if (b.limitReached) {
          limitReached = true;
          limitMessage = b.limitMessage;
        }
        processedEligible += batchRows.length;
        const pct = Math.max(10, Math.round((processedEligible / Math.max(1, eligible.length)) * 100));
        els.progressFill.style.width = `${pct}%`;
        els.progressBar.setAttribute('aria-valuenow', String(pct));
        els.progressStatusText.textContent = `Processed ${processedEligible} of ${eligible.length} records (${summary.created} created, ${summary.updated} updated, ${summary.failed} failed).`;
      }

      allLedger.sort((a, b) => a.rowNumber - b.rowNumber);
      state.job = {
        jobId: `batch_${Date.now()}`,
        collectionId: state.plan.collectionId,
        locale: state.plan.locale,
        status: summary.failed > 0 ? 'partial' : 'completed',
        cmsDashboardUrl,
        limitReached,
        limitMessage,
        summary,
        ledger: allLedger
      };
      renderResultsStep();
      setStep('results');
      announce(`Import ${state.job.status}: ${summary.completed} drafts written.`);
      return;
    }

    const { jobId } = await api(`/api/studio/plans/${encodeURIComponent(state.plan.planId)}/commit?async=1`, {
      method: 'POST',
      body: JSON.stringify({
        excludedRowNumbers: Array.from(state.excludedRows),
        skipConflicts: state.skipConflicts
      })
    });

    await new Promise((resolve, reject) => {
      const es = new EventSource(`/api/studio/jobs/${encodeURIComponent(jobId)}/stream`);

      es.addEventListener('progress', (ev) => {
        const p = JSON.parse(ev.data);
        const pct = p.total > 0 ? Math.max(10, Math.round((p.processed / p.total) * 100)) : 50;
        els.progressFill.style.width = `${pct}%`;
        els.progressBar.setAttribute('aria-valuenow', String(pct));
        els.progressStatusText.textContent = `${p.processed} of ${p.total} records processed (${p.lastSlug}). The published site continues serving its existing content.`;
      });

      es.addEventListener('done', (ev) => {
        es.close();
        const data = JSON.parse(ev.data);
        els.progressFill.style.width = '100%';
        els.progressBar.setAttribute('aria-valuenow', '100');
        state.job = data.job;
        renderResultsStep();
        setStep('results');
        announce(`Import ${data.job.status}: ${data.job.summary.completed} drafts written.`);
        resolve();
      });

      es.addEventListener('job_error', (ev) => {
        es.close();
        const payload = JSON.parse(ev.data);
        const err = new Error(payload.error || 'Import failed');
        err.code = payload.code;
        reject(err);
      });

      es.onerror = () => {
        es.close();
        reject(new Error('Lost connection while streaming import progress. Check Import History for job status.'));
      };
    });
  } catch (err) {
    if (
      err.code === 'PLAN_NOT_FOUND' ||
      err.code === 'PLAN_EXPIRED' ||
      err.code === 'PLAN_INVALIDATED' ||
      err.code === 'CMS_DRIFT' ||
      err.code === 'SCHEMA_DRIFT'
    ) {
      showStalePreviewState('Preview expired', err.message);
    } else {
      setStep('preview');
      showAlert('Import Failed', err.message);
    }
    els.btnCommitImport.disabled = false;
  }
}

function renderResultsStep() {
  const job = state.job;
  const unresolvedCount = job.summary.failed + job.summary.uncertain;
  const isPartial = unresolvedCount > 0 && job.summary.completed > 0;

  if (job.limitReached) {
    els.headingResults.textContent = 'Webflow CMS item limit reached';
    els.resultsMeta.textContent =
      job.limitMessage || 'Maximum CMS items allowed on your current Webflow plan reached.';
    els.resultsBanner.hidden = false;
    els.resultsBannerTitle.textContent = `Maximum CMS items limit reached (${job.summary.completed} of ${job.summary.total} applied)`;
    els.resultsBannerSub.textContent =
      'Remaining new items were skipped without sending extra requests. Upgrade to CMS Hosting in Webflow to import the rest.';
    showAlert(
      'Maximum CMS items limit reached',
      job.limitMessage || 'Add CMS Hosting in Webflow to create more items.',
      'warn'
    );
  } else {
    els.headingResults.textContent = isPartial ? 'Import partially completed' : 'Import completed';
    els.resultsMeta.textContent = isPartial
      ? 'Review the results before retrying unconfirmed records.'
      : `${job.summary.completed} of ${job.summary.total} records applied as staged drafts.`;

    els.resultsBanner.hidden = false;
    els.resultsBannerTitle.textContent = `${job.summary.completed} of ${job.summary.total} records applied`;
    els.resultsBannerSub.textContent = isPartial
      ? 'Retry only the failed and skipped rows after a fresh preview.'
      : 'Live published items remain unchanged until published in Webflow CMS.';
  }

  els.linkWebflowCms.href = job.cmsDashboardUrl;
  els.linkWebflowCms.hidden = isPartial || Boolean(job.limitReached);
  els.btnReviewRemaining.hidden = !(isPartial || job.limitReached);

  state.resultsLedger = job.ledger;
  state.resultsRenderedCount = 0;
  els.resultsRowList.innerHTML = '';
  appendResultsPage();
}

function appendResultsPage() {
  const total = state.resultsLedger.length;
  if (state.resultsRenderedCount >= total) {
    els.resultsLoadMoreWrap.hidden = true;
    return;
  }
  const rowByNum = new Map((state.plan?.rows || []).map((r) => [r.rowNumber, r]));
  const nextEnd = Math.min(state.resultsRenderedCount + PAGE_SIZE, total);
  const slice = state.resultsLedger.slice(state.resultsRenderedCount, nextEnd);

  const html = slice
    .map((entry) => {
      const planRow = rowByNum.get(entry.rowNumber);
      const titleText = escapeHtml(planRow?.name || entry.slug || `Record ${entry.rowNumber}`);

      let badgeLabel = 'Draft';
      let badgeClass = 'badge-draft';
      let detailText = 'Created as a draft.';

      if (entry.outcome === 'completed' && entry.action === 'update') {
        badgeLabel = 'Staged';
        badgeClass = 'badge-staged';
        detailText = 'Updated the staged summary.';
      } else if (entry.outcome === 'failed' || entry.outcome === 'uncertain') {
        badgeLabel = 'Failed';
        badgeClass = 'badge-failed';
        detailText = entry.error || 'The request failed. Recheck the collection before retrying.';
      } else if (entry.outcome === 'skipped') {
        badgeLabel = 'Skipped';
        badgeClass = 'badge-skipped';
        detailText = entry.error || 'Unchanged in staged CMS.';
      }

      return `<div class="row-card">
        <div class="row-card-main">
          <p class="row-card-title">${entry.rowNumber}. ${titleText}</p>
          <p class="row-card-slug">${escapeHtml(entry.slug)}</p>
          <p class="row-card-detail">${escapeHtml(detailText)}</p>
        </div>
        <span class="badge ${badgeClass}">${badgeLabel}</span>
      </div>`;
    })
    .join('');

  els.resultsRowList.insertAdjacentHTML('beforeend', html);
  state.resultsRenderedCount = nextEnd;

  const remaining = total - nextEnd;
  if (remaining > 0) {
    els.resultsLoadMoreWrap.hidden = false;
    els.resultsShowingCount.textContent = `Showing ${nextEnd} of ${total} records`;
    els.btnResultsLoadMore.textContent = `Load ${Math.min(PAGE_SIZE, remaining)} more`;
  } else {
    els.resultsLoadMoreWrap.hidden = true;
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Event Wiring
els.dropzone.addEventListener('click', (e) => {
  if (e.target === els.btnBrowseFile) return;
  els.fileInput.click();
});
els.btnBrowseFile.addEventListener('click', (e) => {
  e.stopPropagation();
  els.fileInput.click();
});
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});
els.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.dropzone.classList.add('dragover');
});
els.dropzone.addEventListener('dragleave', () => els.dropzone.classList.remove('dragover'));
els.dropzone.addEventListener('drop', async (e) => {
  e.preventDefault();
  els.dropzone.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) await handleCsvInput(file.name, await file.text());
});
els.fileInput.addEventListener('change', async () => {
  const file = els.fileInput.files?.[0];
  if (file) await handleCsvInput(file.name, await file.text());
  els.fileInput.value = '';
});

els.btnChangeFile.addEventListener('click', () => setStep('upload'));
els.btnGeneratePreview.addEventListener('click', generatePreview);
els.btnBackToMap.addEventListener('click', () => setStep('map'));
els.btnCommitImport.addEventListener('click', commitImport);
els.btnRegeneratePreview.addEventListener('click', generatePreview);

els.btnReviewRemaining.addEventListener('click', async () => {
  if (!state.job || !state.csvText) return;
  const unresolvedRowNums = new Set(
    state.job.ledger
      .filter((e) => e.outcome === 'failed' || e.outcome === 'uncertain' || (e.outcome === 'skipped' && e.action !== 'skip'))
      .map((e) => e.rowNumber)
  );
  if (unresolvedRowNums.size === 0) return;
  const lines = state.csvText.trim().split(/\r?\n/);
  const headerLine = lines[0];
  const filteredLines = [headerLine, ...Array.from(unresolvedRowNums).map((n) => lines[n]).filter(Boolean)];
  state.csvText = filteredLines.join('\n');
  await generatePreview();
});

els.btnNewImport.addEventListener('click', () => {
  state.plan = null;
  state.job = null;
  clearAlert();
  setStep('upload');
});

document.querySelectorAll('.stat-card').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.filter = state.filter === btn.dataset.filter ? 'All' : btn.dataset.filter;
    renderPreviewStep();
  });
});

els.btnShowAllFilter.addEventListener('click', () => {
  state.filter = 'All';
  state.searchQuery = '';
  els.inputPreviewSearch.value = '';
  renderPreviewStep();
});

els.selectLocale.addEventListener('change', () => {
  state.locale = els.selectLocale.value;
});

els.chkSkipConflicts.addEventListener('change', () => {
  state.skipConflicts = els.chkSkipConflicts.checked;
  updateCommitButtonState();
});

els.previewRowList.addEventListener('change', (e) => {
  const cb = e.target;
  if (!cb.classList?.contains('row-exclude-cb')) return;
  const rowNum = Number(cb.dataset.row);
  if (cb.checked) state.excludedRows.delete(rowNum);
  else state.excludedRows.add(rowNum);
  cb.closest('.row-card')?.classList.toggle('excluded', !cb.checked);
  updateCommitButtonState();
});

els.inputPreviewSearch.addEventListener('input', () => {
  state.searchQuery = els.inputPreviewSearch.value;
  renderPreviewStep();
});

document.querySelectorAll('.step-item').forEach((el) => {
  el.addEventListener('click', () => {
    if (!el.classList.contains('done')) return;
    const target = el.dataset.step;
    if (target === 'upload' || target === 'map') {
      setStep(target);
    }
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!els.modalConnect.hidden) closeConnectModal();
    if (!els.modalCreateField.hidden) closeCreateFieldModal();
    if (els.modalTransforms && !els.modalTransforms.hidden) closeTransformsModal();
    if (els.modalEditRow && !els.modalEditRow.hidden) closeEditRowModal();
    if (els.accountMenu.open) els.accountMenu.open = false;
    if (els.connectMenu.open) els.connectMenu.open = false;
  }
});

els.btnPreviewLoadMore.addEventListener('click', appendPreviewPage);
els.btnResultsLoadMore.addEventListener('click', appendResultsPage);

els.selectSite.addEventListener('change', async () => {
  try {
    await api('/api/studio/auth/site', {
      method: 'POST',
      body: JSON.stringify({ siteId: els.selectSite.value })
    });
    await function downloadCsvFile(filename, headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

els.btnExportCollection.addEventListener('click', () => {
  const colId = els.selectCollection.value;
  if (!colId) return;
  window.location.href = `/api/studio/collections/${encodeURIComponent(colId)}/export`;
});

els.btnDownloadConflicts.addEventListener('click', () => {
  if (!state.plan) return;
  const conflicts = state.plan.rows.filter((r) => r.classification === 'Conflict');
  downloadCsvFile(
    'import-conflicts.csv',
    ['Row', 'Name', 'Slug', 'Issues'],
    conflicts.map((r) => [r.rowNumber, r.name || '', r.slug || '', r.issues.join(' | ')])
  );
});

els.btnDownloadAudit.addEventListener('click', () => {
  if (!state.job) return;
  downloadCsvFile(
    `${state.job.jobId}-audit.csv`,
    ['Row', 'Operation ID', 'Slug', 'Action', 'Outcome', 'Item ID', 'Details'],
    state.job.ledger.map((e) => [e.rowNumber, e.operationId, e.slug, e.action, e.outcome, e.itemId || '', e.error || 'OK'])
  );
});

els.btnHistory.addEventListener('click', async () => {
  try {
    const data = await api('/api/studio/jobs');
    const jobs = data.jobs || [];
    if (jobs.length === 0) {
      els.historyList.innerHTML = '<div class="row-card"><div class="row-card-main"><p class="row-card-title">No import jobs yet</p><p class="row-card-detail">Completed staged draft imports in this session will appear here.</p></div></div>';
    } else {
      els.historyList.innerHTML = jobs
        .map((j) => {
          const ledgerHtml = (j.ledger || [])
            .slice(0, 50)
            .map(
              (e) => `<div class="history-ledger-row"><span>Row ${e.rowNumber} · <code>${escapeHtml(e.slug)}</code></span><span>${escapeHtml(e.action)} (${escapeHtml(e.outcome)})</span></div>`
            )
            .join('');
          return `<div class="row-card history-card" data-job-id="${escapeHtml(j.jobId)}" tabindex="0" role="button" aria-expanded="false">
            <div class="row-card-main">
              <p class="row-card-title">${escapeHtml(j.collectionName)} (${escapeHtml(j.jobId)})</p>
              <p class="row-card-slug">${new Date(j.startedAt).toLocaleString()} · Click to view rows</p>
              <p class="row-card-detail">Created: ${j.summary.created} · Updated: ${j.summary.updated} · Skipped: ${j.summary.skipped} · Failed: ${j.summary.failed + j.summary.uncertain}</p>
              <div class="history-ledger" hidden>${ledgerHtml}</div>
            </div>
            <span class="badge ${j.status === 'completed' ? 'badge-create' : 'badge-conflict'}">${escapeHtml(j.status)}</span>
          </div>`;
        })
        .join('');

      els.historyList.querySelectorAll('.history-card').forEach((card) => {
        const toggle = () => {
          const ledger = card.querySelector('.history-ledger');
          if (!ledger) return;
          ledger.hidden = !ledger.hidden;
          card.setAttribute('aria-expanded', String(!ledger.hidden));
        };
        card.addEventListener('click', toggle);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        });
      });
    }
    setStep('history');
  } catch (err) {
    showAlert('Could not load history', err.message);
  }
});

els.btnCloseHistory.addEventListener('click', () => {
  setStep(state.job ? 'results' : state.plan ? 'preview' : 'upload');
});

init();
    announce('Switched active Webflow site.');
  } catch (err) {
    showAlert('Site Switch Failed', err.message);
  }
});

els.btnDisconnectWebflow.addEventListener('click', async () => {
  try {
    await api('/api/studio/auth/logout', { method: 'POST' });
    await function downloadCsvFile(filename, headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

els.btnExportCollection.addEventListener('click', () => {
  const colId = els.selectCollection.value;
  if (!colId) return;
  window.location.href = `/api/studio/collections/${encodeURIComponent(colId)}/export`;
});

els.btnDownloadConflicts.addEventListener('click', () => {
  if (!state.plan) return;
  const conflicts = state.plan.rows.filter((r) => r.classification === 'Conflict');
  downloadCsvFile(
    'import-conflicts.csv',
    ['Row', 'Name', 'Slug', 'Issues'],
    conflicts.map((r) => [r.rowNumber, r.name || '', r.slug || '', r.issues.join(' | ')])
  );
});

els.btnDownloadAudit.addEventListener('click', () => {
  if (!state.job) return;
  downloadCsvFile(
    `${state.job.jobId}-audit.csv`,
    ['Row', 'Operation ID', 'Slug', 'Action', 'Outcome', 'Item ID', 'Details'],
    state.job.ledger.map((e) => [e.rowNumber, e.operationId, e.slug, e.action, e.outcome, e.itemId || '', e.error || 'OK'])
  );
});

els.btnHistory.addEventListener('click', async () => {
  try {
    const data = await api('/api/studio/jobs');
    const jobs = data.jobs || [];
    if (jobs.length === 0) {
      els.historyList.innerHTML = '<div class="row-card"><div class="row-card-main"><p class="row-card-title">No import jobs yet</p><p class="row-card-detail">Completed staged draft imports in this session will appear here.</p></div></div>';
    } else {
      els.historyList.innerHTML = jobs
        .map((j) => {
          const ledgerHtml = (j.ledger || [])
            .slice(0, 50)
            .map(
              (e) => `<div class="history-ledger-row"><span>Row ${e.rowNumber} · <code>${escapeHtml(e.slug)}</code></span><span>${escapeHtml(e.action)} (${escapeHtml(e.outcome)})</span></div>`
            )
            .join('');
          return `<div class="row-card history-card" data-job-id="${escapeHtml(j.jobId)}" tabindex="0" role="button" aria-expanded="false">
            <div class="row-card-main">
              <p class="row-card-title">${escapeHtml(j.collectionName)} (${escapeHtml(j.jobId)})</p>
              <p class="row-card-slug">${new Date(j.startedAt).toLocaleString()} · Click to view rows</p>
              <p class="row-card-detail">Created: ${j.summary.created} · Updated: ${j.summary.updated} · Skipped: ${j.summary.skipped} · Failed: ${j.summary.failed + j.summary.uncertain}</p>
              <div class="history-ledger" hidden>${ledgerHtml}</div>
            </div>
            <span class="badge ${j.status === 'completed' ? 'badge-create' : 'badge-conflict'}">${escapeHtml(j.status)}</span>
          </div>`;
        })
        .join('');

      els.historyList.querySelectorAll('.history-card').forEach((card) => {
        const toggle = () => {
          const ledger = card.querySelector('.history-ledger');
          if (!ledger) return;
          ledger.hidden = !ledger.hidden;
          card.setAttribute('aria-expanded', String(!ledger.hidden));
        };
        card.addEventListener('click', toggle);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        });
      });
    }
    setStep('history');
  } catch (err) {
    showAlert('Could not load history', err.message);
  }
});

els.btnCloseHistory.addEventListener('click', () => {
  setStep(state.job ? 'results' : state.plan ? 'preview' : 'upload');
});

init();
    announce('Disconnected Webflow account.');
  } catch (err) {
    showAlert('Disconnect Failed', err.message);
  }
});

function closeConnectModal() {
  els.modalConnect.hidden = true;
  els.inputWebflowToken.value = '';
  els.connectError.hidden = true;
}

function openTokenModal() {
  els.connectError.hidden = true;
  els.modalConnect.hidden = false;
  els.inputWebflowToken.focus();
}

let createFieldCsvManuallyPicked = false;

function syncCreateFieldTypeUI() {
  const type = els.selectFieldType.value;
  els.groupFieldOptions.hidden = type !== 'Option';
  els.groupFieldRef.hidden = type !== 'Reference' && type !== 'MultiReference';
}

function openCreateFieldModal(prefill = null) {
  if (!state.collectionId) return;
  createFieldCsvManuallyPicked = false;
  els.createFieldError.hidden = true;
  els.formCreateField.reset();
  els.selectFieldType.value = prefill?.type || 'PlainText';
  syncCreateFieldTypeUI();

  // Populate target collections for Reference/MultiReference
  els.selectFieldRefCollection.innerHTML = '';
  const allCols = state.config?.collections || [];
  const otherCols = allCols.filter((c) => c.id !== state.collectionId);
  const targetCols = otherCols.length ? otherCols : allCols;
  const prefillNorm = (prefill?.displayName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const col of targetCols) {
    const opt = document.createElement('option');
    opt.value = col.id;
    opt.textContent = col.displayName;
    const colNorm = (col.displayName || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (prefillNorm && (colNorm === prefillNorm || colNorm.includes(prefillNorm) || prefillNorm.includes(colNorm))) {
      opt.selected = true;
    }
    els.selectFieldRefCollection.appendChild(opt);
  }

  // Populate CSV column dropdown (prefer unmapped columns first, but allow any)
  els.selectFieldCsvCol.innerHTML = '';
  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = '— Do not map yet —';
  els.selectFieldCsvCol.appendChild(noneOpt);
  for (const h of state.headers || []) {
    const opt = document.createElement('option');
    opt.value = h;
    opt.textContent = h;
    els.selectFieldCsvCol.appendChild(opt);
  }

  if (prefill?.displayName) {
    els.inputFieldName.value = prefill.displayName;
  }
  if (prefill?.csvCol) {
    els.selectFieldCsvCol.value = prefill.csvCol;
    createFieldCsvManuallyPicked = true;
  }

  els.modalCreateField.hidden = false;
  els.inputFieldName.focus();
}

const WEBFLOW_EXPORT_META_COLS = new Set([
  'collection id',
  'locale id',
  'item id',
  'archived',
  'draft',
  'created on',
  'updated on',
  'published on'
]);

const SUGGESTED_FIELD_TYPES = [
  ['PlainText', 'Plain text'],
  ['RichText', 'Rich text'],
  ['Image', 'Image URL'],
  ['Link', 'Link'],
  ['Number', 'Number'],
  ['Switch', 'Switch'],
  ['DateTime', 'Date/Time'],
  ['Email', 'Email'],
  ['Phone', 'Phone'],
  ['Color', 'Color'],
  ['VideoLink', 'Video link'],
  ['MultiImage', 'Multi-image'],
  ['Option', 'Option…'],
  ['Reference', 'Reference…'],
  ['MultiReference', 'Multi-ref…']
];

function inferFieldType(header, sampleRows) {
  const vals = (sampleRows || [])
    .map((r) => String(r.values?.[header] ?? '').trim())
    .filter(Boolean);
  const h = header.toLowerCase();

  if (vals.some((v) => /<[a-z][\s\S]*>/i.test(v))) return 'RichText';
  if (
    vals.some((v) => /^https?:\/\/.*\.(png|jpe?g|gif|webp|svg|avif)(\?.*)?$/i.test(v)) ||
    (/\b(image|img|thumbnail|avatar|cover|photo|banner|icon)\b/.test(h) && vals.some((v) => /^https?:\/\//i.test(v)))
  ) {
    return 'Image';
  }
  if (vals.length && vals.every((v) => /^\S+@\S+\.\S+$/.test(v))) return 'Email';
  if (vals.length && vals.every((v) => /^https?:\/\/\S+$/i.test(v))) return 'Link';
  if (vals.length && vals.every((v) => /^#[0-9a-f]{3,8}$/i.test(v))) return 'Color';
  if (vals.length && vals.every((v) => /^(true|false|yes|no)$/i.test(v))) return 'Switch';
  if (vals.length && vals.every((v) => /^-?\d+(\.\d+)?$/.test(v))) return 'Number';
  if (
    vals.length &&
    (vals.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v)) ||
      (/\b(date|time|published|created|updated)\b/.test(h) && vals.every((v) => !Number.isNaN(Date.parse(v)))))
  ) {
    return 'DateTime';
  }
  return 'PlainText';
}

function renderSuggestedFields() {
  if (!els.suggestedFieldsWrap || !els.suggestedFieldsList) return;
  const mappedCols = new Set(
    (state.schema?.fields || [])
      .map((f) => (state.mapping?.[f.slug] || '').trim())
      .filter(Boolean)
  );
  if (state.mapping?.__publishState) {
    mappedCols.add(state.mapping.__publishState.trim());
  }

  const unmapped = (state.headers || []).filter(
    (h) => !mappedCols.has(h) && !WEBFLOW_EXPORT_META_COLS.has(h.trim().toLowerCase())
  );

  if (unmapped.length === 0) {
    els.suggestedFieldsWrap.hidden = true;
    els.suggestedFieldsList.innerHTML = '';
    return;
  }

  els.suggestedFieldsWrap.hidden = false;
  els.suggestedFieldsCount.textContent = `${unmapped.length} unmapped`;
  els.suggestedFieldsList.innerHTML = '';
  if (els.chkSelectAllSuggested) els.chkSelectAllSuggested.checked = false;

  const updateBatchBtn = () => {
    if (!els.btnBatchCreateFields) return;
    const checked = els.suggestedFieldsList.querySelectorAll('.suggested-chk:checked').length;
    els.btnBatchCreateFields.disabled = checked === 0;
    els.btnBatchCreateFields.textContent = `Create selected (${checked})`;
  };

  for (const col of unmapped) {
    const row = document.createElement('div');
    row.className = 'suggested-field-row';
    row.dataset.col = col;

    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'suggested-chk';
    chk.setAttribute('aria-label', `Select ${col} for batch creation`);

    const nameEl = document.createElement('span');
    nameEl.className = 'suggested-field-name';
    nameEl.textContent = col;
    nameEl.title = col;

    const typeSel = document.createElement('select');
    typeSel.className = 'suggested-type-select';
    typeSel.setAttribute('aria-label', `Field type for ${col}`);
    const inferred = inferFieldType(col, state.sampleRows);
    for (const [val, label] of SUGGESTED_FIELD_TYPES) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (val === inferred) opt.selected = true;
      typeSel.appendChild(opt);
    }

    const syncChkAvailability = () => {
      const needsModal = ['Option', 'Reference', 'MultiReference'].includes(typeSel.value);
      chk.disabled = needsModal;
      if (needsModal) chk.checked = false;
      updateBatchBtn();
    };
    typeSel.addEventListener('change', syncChkAvailability);
    chk.addEventListener('change', updateBatchBtn);

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'btn btn-secondary btn-sm';
    createBtn.textContent = '+ Create';
    createBtn.addEventListener('click', async () => {
      const type = typeSel.value;
      if (type === 'Option' || type === 'Reference' || type === 'MultiReference') {
        openCreateFieldModal({ displayName: col, type, csvCol: col });
        return;
      }
      createBtn.disabled = true;
      createBtn.textContent = 'Creating…';
      try {
        const data = await api(`/api/studio/collections/${encodeURIComponent(state.collectionId)}/fields`, {
          method: 'POST',
          body: JSON.stringify({ displayName: col, type, isRequired: false })
        });
        state.schema = data.schema;
        state.mapping[data.field.slug] = col;
        saveMapping(state.config?.siteId, state.collectionId, state.mapping);
        if (state.plan) {
          await api(`/api/studio/plans/${encodeURIComponent(state.plan.planId)}/invalidate`, { method: 'POST' }).catch(() => {});
          state.plan = null;
        }
        renderMappingStep();
        announce(`Created field "${data.field.displayName}" (${type}) and mapped to "${col}".`);
      } catch (err) {
        showAlert('Could not create field', err.message);
        createBtn.disabled = false;
        createBtn.textContent = '+ Create';
      }
    });

    row.appendChild(chk);
    row.appendChild(nameEl);
    row.appendChild(typeSel);
    row.appendChild(createBtn);
    els.suggestedFieldsList.appendChild(row);
    syncChkAvailability();
  }
  updateBatchBtn();
}

els.chkAutoSlug?.addEventListener('change', () => validateMappingClient());

els.filterOp?.addEventListener('change', () => {
  if (!els.filterVal) return;
  const noVal = els.filterOp.value === 'empty' || els.filterOp.value === 'not_empty';
  els.filterVal.disabled = noVal;
  if (noVal) els.filterVal.value = '';
});

els.btnFetchCsvUrl?.addEventListener('click', async () => {
  const url = (els.inputCsvUrl?.value || '').trim();
  if (!url) {
    showAlert('Missing URL', 'Please enter an HTTPS CSV or Google Sheets URL.');
    return;
  }
  clearAlert();
  els.btnFetchCsvUrl.disabled = true;
  els.btnFetchCsvUrl.textContent = 'Fetching…';
  try {
    const data = await api('/api/studio/fetch-csv', {
      method: 'POST',
      body: JSON.stringify({ url })
    });
    await handleCsvInput(data.filename, data.csvText);
  } catch (err) {
    showAlert('Could not fetch CSV URL', err.message);
  } finally {
    els.btnFetchCsvUrl.disabled = false;
    els.btnFetchCsvUrl.textContent = 'Fetch CSV';
  }
});

els.chkSelectAllSuggested?.addEventListener('change', () => {
  const checked = els.chkSelectAllSuggested.checked;
  els.suggestedFieldsList.querySelectorAll('.suggested-chk:not(:disabled)').forEach((c) => {
    c.checked = checked;
  });
  const count = els.suggestedFieldsList.querySelectorAll('.suggested-chk:checked').length;
  if (els.btnBatchCreateFields) {
    els.btnBatchCreateFields.disabled = count === 0;
    els.btnBatchCreateFields.textContent = `Create selected (${count})`;
  }
});

els.btnBatchCreateFields?.addEventListener('click', async () => {
  const rows = Array.from(els.suggestedFieldsList.querySelectorAll('.suggested-field-row'));
  const fields = [];
  for (const r of rows) {
    const chk = r.querySelector('.suggested-chk');
    const sel = r.querySelector('.suggested-type-select');
    if (chk?.checked && !chk.disabled) {
      fields.push({ displayName: r.dataset.col, csvCol: r.dataset.col, type: sel.value, isRequired: false });
    }
  }
  if (fields.length === 0) return;

  els.btnBatchCreateFields.disabled = true;
  els.btnBatchCreateFields.textContent = `Creating ${fields.length}…`;
  try {
    const data = await api(`/api/studio/collections/${encodeURIComponent(state.collectionId)}/fields/batch`, {
      method: 'POST',
      body: JSON.stringify({ fields })
    });
    state.schema = data.schema;
    for (const item of data.created || []) {
      state.mapping[item.field.slug] = item.csvCol;
    }
    saveMapping(state.config?.siteId, state.collectionId, state.mapping);
    renderMappingStep();
    if (data.failed?.length) {
      showAlert('Some fields could not be created', data.failed.map((f) => `${f.displayName}: ${f.error}`).join(' '), 'warn');
    } else {
      announce(`Created ${data.created.length} CMS fields and mapped them.`);
    }
  } catch (err) {
    showAlert('Batch field creation failed', err.message);
  }
});

let activeTransformFieldSlug = null;

function openTransformsModal(field) {
  activeTransformFieldSlug = field.slug;
  els.transformsFieldSubtitle.textContent = `${field.displayName} (${field.type})`;
  els.tfMarkdownRow.hidden = field.type !== 'RichText';
  if (els.tfPrefixGroup) {
    els.tfPrefixGroup.hidden = !['Image', 'MultiImage', 'Link', 'VideoLink'].includes(field.type);
  }
  if (els.tfDelimiterGroup) {
    els.tfDelimiterGroup.hidden = !['MultiReference', 'MultiImage'].includes(field.type);
  }

  const rules = state.transforms[field.slug] || [];
  els.tfTrim.checked = rules.some((r) => r.type === 'trim');
  els.tfMarkdown.checked = rules.some((r) => r.type === 'markdownToHtml');
  const caseRule = rules.find((r) => r.type === 'lowercase' || r.type === 'uppercase');
  els.tfCase.value = caseRule ? caseRule.type : '';
  els.tfPrefix.value = rules.find((r) => r.type === 'prefix')?.value || '';
  els.tfSuffix.value = rules.find((r) => r.type === 'suffix')?.value || '';
  const fr = rules.find((r) => r.type === 'findReplace');
  els.tfFind.value = fr?.find || '';
  els.tfReplace.value = fr?.replace || '';
  els.tfDefault.value = rules.find((r) => r.type === 'defaultFallback')?.value || '';
  els.tfDelimiter.value = rules.find((r) => r.type === 'splitDelimiter')?.delimiter || '';

  if (els.tfAdvancedDetails) {
    els.tfAdvancedDetails.open = Boolean(els.tfTrim.checked || els.tfCase.value || els.tfSuffix.value);
  }

  els.modalTransforms.hidden = false;
}

function closeTransformsModal() {
  els.modalTransforms.hidden = true;
  activeTransformFieldSlug = null;
}

els.btnCloseTransforms?.addEventListener('click', closeTransformsModal);
els.modalTransforms?.addEventListener('click', (e) => {
  if (e.target === els.modalTransforms) closeTransformsModal();
});
els.btnClearTransforms?.addEventListener('click', () => {
  if (!activeTransformFieldSlug) return;
  delete state.transforms[activeTransformFieldSlug];
  closeTransformsModal();
  renderMappingStep();
});
els.formTransforms?.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!activeTransformFieldSlug) return;
  const rules = [];
  if (els.tfTrim.checked) rules.push({ type: 'trim' });
  if (els.tfDefault.value !== '') rules.push({ type: 'defaultFallback', value: els.tfDefault.value });
  if (els.tfFind.value !== '') rules.push({ type: 'findReplace', find: els.tfFind.value, replace: els.tfReplace.value });
  if (els.tfCase.value) rules.push({ type: els.tfCase.value });
  if (els.tfPrefix.value !== '') rules.push({ type: 'prefix', value: els.tfPrefix.value });
  if (els.tfSuffix.value !== '') rules.push({ type: 'suffix', value: els.tfSuffix.value });
  if (els.tfDelimiter.value !== '') rules.push({ type: 'splitDelimiter', delimiter: els.tfDelimiter.value });
  if (els.tfMarkdown.checked) rules.push({ type: 'markdownToHtml' });

  if (rules.length > 0) state.transforms[activeTransformFieldSlug] = rules;
  else delete state.transforms[activeTransformFieldSlug];

  closeTransformsModal();
  renderMappingStep();
});

function closeCreateFieldModal() {
  els.modalCreateField.hidden = true;
  els.createFieldError.hidden = true;
}

els.btnOpenCreateField?.addEventListener('click', () => openCreateFieldModal());
els.btnCloseCreateField?.addEventListener('click', closeCreateFieldModal);
els.modalCreateField?.addEventListener('click', (e) => {
  if (e.target === els.modalCreateField) closeCreateFieldModal();
});
els.selectFieldType?.addEventListener('change', syncCreateFieldTypeUI);
els.selectFieldCsvCol?.addEventListener('change', () => {
  createFieldCsvManuallyPicked = true;
});
els.inputFieldName?.addEventListener('input', () => {
  if (createFieldCsvManuallyPicked) return;
  const normalized = els.inputFieldName.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!normalized) {
    els.selectFieldCsvCol.value = '';
    return;
  }
  const match = (state.headers || []).find(
    (h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '') === normalized
  );
  if (match) els.selectFieldCsvCol.value = match;
});

els.formCreateField?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const displayName = els.inputFieldName.value.trim();
  const type = els.selectFieldType.value;
  const helpText = els.inputFieldHelp.value.trim();
  const isRequired = els.inputFieldRequired.checked;
  const csvCol = els.selectFieldCsvCol.value;

  if (!displayName) {
    els.createFieldError.textContent = 'Please enter a display name.';
    els.createFieldError.hidden = false;
    return;
  }

  const payload = { displayName, type, isRequired };
  if (helpText) payload.helpText = helpText;

  if (type === 'Option') {
    const options = els.inputFieldOptions.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name }));
    if (options.length === 0) {
      els.createFieldError.textContent = 'Enter at least one option choice (comma-separated).';
      els.createFieldError.hidden = false;
      return;
    }
    payload.metadata = { options };
  } else if (type === 'Reference' || type === 'MultiReference') {
    const refCollectionId = els.selectFieldRefCollection.value;
    if (!refCollectionId) {
      els.createFieldError.textContent = 'Select a target collection for the reference field.';
      els.createFieldError.hidden = false;
      return;
    }
    payload.metadata = { collectionId: refCollectionId };
  }

  els.createFieldError.hidden = true;
  els.btnSubmitCreateField.disabled = true;
  els.btnSubmitCreateField.textContent = 'Creating field…';

  try {
    const data = await api(`/api/studio/collections/${encodeURIComponent(state.collectionId)}/fields`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    state.schema = data.schema;
    if (csvCol) {
      state.mapping[data.field.slug] = csvCol;
      saveMapping(state.config?.siteId, state.collectionId, state.mapping);
    }
    if (state.plan) {
      await api(`/api/studio/plans/${encodeURIComponent(state.plan.planId)}/invalidate`, { method: 'POST' }).catch(() => {});
      state.plan = null;
    }

    renderMappingStep();
    closeCreateFieldModal();
    announce(`Created field "${data.field.displayName}" in Webflow.`);
  } catch (err) {
    els.createFieldError.textContent = err.message;
    els.createFieldError.hidden = false;
  } finally {
    els.btnSubmitCreateField.disabled = false;
    els.btnSubmitCreateField.textContent = 'Create field in Webflow';
  }
});

function handleConnectClick() {
  if (state.config?.oauthConfigured) {
    window.location.href = '/api/studio/auth/webflow';
    return;
  }
  openTokenModal();
}

els.btnConnectWebflow.addEventListener('click', () => {
  els.connectMenu.open = false;
  handleConnectClick();
});
els.btnConnectTokenMenu.addEventListener('click', () => {
  els.connectMenu.open = false;
  openTokenModal();
});
els.btnConnectCta.addEventListener('click', handleConnectClick);
els.btnSwitchOAuth.addEventListener('click', () => {
  els.accountMenu.open = false;
  handleConnectClick();
});
els.btnUseToken.addEventListener('click', () => {
  els.accountMenu.open = false;
  openTokenModal();
});
els.btnUseTokenCta.addEventListener('click', openTokenModal);
document.addEventListener('click', (e) => {
  if (els.accountMenu.open && !els.accountMenu.contains(e.target)) {
    els.accountMenu.open = false;
  }
  if (els.connectMenu.open && !els.connectMenu.contains(e.target)) {
    els.connectMenu.open = false;
  }
});

els.btnCloseConnect.addEventListener('click', closeConnectModal);

els.formConnectToken.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.connectError.hidden = true;
  els.btnSubmitToken.disabled = true;
  els.btnSubmitToken.textContent = 'Connecting…';
  try {
    await api('/api/studio/auth/token', {
      method: 'POST',
      body: JSON.stringify({ token: els.inputWebflowToken.value })
    });
    closeConnectModal();
    await function downloadCsvFile(filename, headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

els.btnExportCollection.addEventListener('click', () => {
  const colId = els.selectCollection.value;
  if (!colId) return;
  window.location.href = `/api/studio/collections/${encodeURIComponent(colId)}/export`;
});

els.btnDownloadConflicts.addEventListener('click', () => {
  if (!state.plan) return;
  const conflicts = state.plan.rows.filter((r) => r.classification === 'Conflict');
  downloadCsvFile(
    'import-conflicts.csv',
    ['Row', 'Name', 'Slug', 'Issues'],
    conflicts.map((r) => [r.rowNumber, r.name || '', r.slug || '', r.issues.join(' | ')])
  );
});

els.btnDownloadAudit.addEventListener('click', () => {
  if (!state.job) return;
  downloadCsvFile(
    `${state.job.jobId}-audit.csv`,
    ['Row', 'Operation ID', 'Slug', 'Action', 'Outcome', 'Item ID', 'Details'],
    state.job.ledger.map((e) => [e.rowNumber, e.operationId, e.slug, e.action, e.outcome, e.itemId || '', e.error || 'OK'])
  );
});

els.btnHistory.addEventListener('click', async () => {
  try {
    const data = await api('/api/studio/jobs');
    const jobs = data.jobs || [];
    if (jobs.length === 0) {
      els.historyList.innerHTML = '<div class="row-card"><div class="row-card-main"><p class="row-card-title">No import jobs yet</p><p class="row-card-detail">Completed staged draft imports in this session will appear here.</p></div></div>';
    } else {
      els.historyList.innerHTML = jobs
        .map((j) => {
          const ledgerHtml = (j.ledger || [])
            .slice(0, 50)
            .map(
              (e) => `<div class="history-ledger-row"><span>Row ${e.rowNumber} · <code>${escapeHtml(e.slug)}</code></span><span>${escapeHtml(e.action)} (${escapeHtml(e.outcome)})</span></div>`
            )
            .join('');
          return `<div class="row-card history-card" data-job-id="${escapeHtml(j.jobId)}" tabindex="0" role="button" aria-expanded="false">
            <div class="row-card-main">
              <p class="row-card-title">${escapeHtml(j.collectionName)} (${escapeHtml(j.jobId)})</p>
              <p class="row-card-slug">${new Date(j.startedAt).toLocaleString()} · Click to view rows</p>
              <p class="row-card-detail">Created: ${j.summary.created} · Updated: ${j.summary.updated} · Skipped: ${j.summary.skipped} · Failed: ${j.summary.failed + j.summary.uncertain}</p>
              <div class="history-ledger" hidden>${ledgerHtml}</div>
            </div>
            <span class="badge ${j.status === 'completed' ? 'badge-create' : 'badge-conflict'}">${escapeHtml(j.status)}</span>
          </div>`;
        })
        .join('');

      els.historyList.querySelectorAll('.history-card').forEach((card) => {
        const toggle = () => {
          const ledger = card.querySelector('.history-ledger');
          if (!ledger) return;
          ledger.hidden = !ledger.hidden;
          card.setAttribute('aria-expanded', String(!ledger.hidden));
        };
        card.addEventListener('click', toggle);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        });
      });
    }
    setStep('history');
  } catch (err) {
    showAlert('Could not load history', err.message);
  }
});

els.btnCloseHistory.addEventListener('click', () => {
  setStep(state.job ? 'results' : state.plan ? 'preview' : 'upload');
});

init();
    announce('Connected to Webflow account.');
  } catch (err) {
    els.connectError.hidden = false;
    els.connectError.textContent = err.message;
  } finally {
    els.btnSubmitToken.disabled = false;
    els.btnSubmitToken.textContent = 'Connect';
  }
});

if ('IntersectionObserver' in window) {
  const previewObserver = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting && !els.panelPreview.hidden) appendPreviewPage();
    },
    { root: els.previewScrollBox, rootMargin: '120px' }
  );
  previewObserver.observe(els.previewLoadMoreWrap);

  const resultsObserver = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting && !els.panelResults.hidden) appendResultsPage();
    },
    { root: els.resultsScrollBox, rootMargin: '120px' }
  );
  resultsObserver.observe(els.resultsLoadMoreWrap);
}

function downloadCsvFile(filename, headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

els.btnExportCollection.addEventListener('click', () => {
  const colId = els.selectCollection.value;
  if (!colId) return;
  window.location.href = `/api/studio/collections/${encodeURIComponent(colId)}/export`;
});

els.btnDownloadConflicts.addEventListener('click', () => {
  if (!state.plan) return;
  const conflicts = state.plan.rows.filter((r) => r.classification === 'Conflict');
  downloadCsvFile(
    'import-conflicts.csv',
    ['Row', 'Name', 'Slug', 'Issues'],
    conflicts.map((r) => [r.rowNumber, r.name || '', r.slug || '', r.issues.join(' | ')])
  );
});

els.btnDownloadAudit.addEventListener('click', () => {
  if (!state.job) return;
  downloadCsvFile(
    `${state.job.jobId}-audit.csv`,
    ['Row', 'Operation ID', 'Slug', 'Action', 'Outcome', 'Item ID', 'Details'],
    state.job.ledger.map((e) => [e.rowNumber, e.operationId, e.slug, e.action, e.outcome, e.itemId || '', e.error || 'OK'])
  );
});

els.btnHistory.addEventListener('click', async () => {
  try {
    const data = await api('/api/studio/jobs');
    const jobs = data.jobs || [];
    if (jobs.length === 0) {
      els.historyList.innerHTML = '<div class="row-card"><div class="row-card-main"><p class="row-card-title">No import jobs yet</p><p class="row-card-detail">Completed staged draft imports in this session will appear here.</p></div></div>';
    } else {
      els.historyList.innerHTML = jobs
        .map((j) => {
          const ledgerHtml = (j.ledger || [])
            .slice(0, 50)
            .map(
              (e) => `<div class="history-ledger-row"><span>Row ${e.rowNumber} · <code>${escapeHtml(e.slug)}</code></span><span>${escapeHtml(e.action)} (${escapeHtml(e.outcome)})</span></div>`
            )
            .join('');
          return `<div class="row-card history-card" data-job-id="${escapeHtml(j.jobId)}" tabindex="0" role="button" aria-expanded="false">
            <div class="row-card-main">
              <p class="row-card-title">${escapeHtml(j.collectionName)} (${escapeHtml(j.jobId)})</p>
              <p class="row-card-slug">${new Date(j.startedAt).toLocaleString()} · Click to view rows</p>
              <p class="row-card-detail">Created: ${j.summary.created} · Updated: ${j.summary.updated} · Skipped: ${j.summary.skipped} · Failed: ${j.summary.failed + j.summary.uncertain}</p>
              <div class="history-ledger" hidden>${ledgerHtml}</div>
            </div>
            <span class="badge ${j.status === 'completed' ? 'badge-create' : 'badge-conflict'}">${escapeHtml(j.status)}</span>
          </div>`;
        })
        .join('');

      els.historyList.querySelectorAll('.history-card').forEach((card) => {
        const toggle = () => {
          const ledger = card.querySelector('.history-ledger');
          if (!ledger) return;
          ledger.hidden = !ledger.hidden;
          card.setAttribute('aria-expanded', String(!ledger.hidden));
        };
        card.addEventListener('click', toggle);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        });
      });
    }
    setStep('history');
  } catch (err) {
    showAlert('Could not load history', err.message);
  }
});

els.btnCloseHistory.addEventListener('click', () => {
  setStep(state.job ? 'results' : state.plan ? 'preview' : 'upload');
});

init();


let editingRowNumber = null;

function openEditRowModal(rowNumber) {
  const parsedRow = (state.parsedRows || []).find((r) => r.rowNumber === rowNumber);
  const planRow = (state.plan?.rows || []).find((r) => r.rowNumber === rowNumber);
  if (!parsedRow || !planRow) return;

  editingRowNumber = rowNumber;
  els.modalEditRowTitle.textContent = `Fix row #${rowNumber}`;
  els.editRowIssues.textContent = (planRow.issues || []).join(' · ');
  els.editRowError.hidden = true;
  els.editRowFields.innerHTML = '';

  const seenCols = new Set();
  const mappedPairs = [];
  for (const field of state.schema?.fields || []) {
    const col = (state.mapping?.[field.slug] || '').trim();
    if (col && !seenCols.has(col)) {
      seenCols.add(col);
      mappedPairs.push({ label: `${field.displayName} (${col})`, col });
    }
  }
  const pubCol = (state.mapping?.__publishState || '').trim();
  if (pubCol && !seenCols.has(pubCol)) {
    seenCols.add(pubCol);
    mappedPairs.push({ label: `Publish State (${pubCol})`, col: pubCol });
  }

  for (const { label, col } of mappedPairs) {
    const group = document.createElement('div');
    group.className = 'form-group';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const val = String(parsedRow.values?.[col] ?? '');
    const input =
      val.length > 120 || val.includes('\n')
        ? document.createElement('textarea')
        : document.createElement('input');
    input.className = 'input';
    if (input.tagName === 'TEXTAREA') input.rows = 4;
    else input.type = 'text';
    input.value = val;
    input.dataset.col = col;
    group.appendChild(lbl);
    group.appendChild(input);
    els.editRowFields.appendChild(group);
  }

  els.modalEditRow.hidden = false;
  els.editRowFields.querySelector('input, textarea')?.focus();
}

function closeEditRowModal() {
  els.modalEditRow.hidden = true;
  els.editRowError.hidden = true;
  editingRowNumber = null;
}

els.previewRowList?.addEventListener('click', (e) => {
  const btn = e.target.closest('.btn-edit-conflict');
  if (!btn) return;
  const rowNum = Number(btn.dataset.row);
  if (Number.isFinite(rowNum)) openEditRowModal(rowNum);
});

els.btnCloseEditRow?.addEventListener('click', closeEditRowModal);
els.modalEditRow?.addEventListener('click', (e) => {
  if (e.target === els.modalEditRow) closeEditRowModal();
});

els.formEditRow?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (editingRowNumber === null) return;
  const parsedRow = (state.parsedRows || []).find((r) => r.rowNumber === editingRowNumber);
  if (!parsedRow) return;

  const prevPlanRow = (state.plan?.rows || []).find((r) => r.rowNumber === editingRowNumber);
  const oldSlug = prevPlanRow?.slug || '';

  els.editRowFields.querySelectorAll('[data-col]').forEach((el) => {
    parsedRow.values[el.dataset.col] = el.value;
  });

  els.editRowError.hidden = true;
  els.btnSaveEditRow.disabled = true;
  els.btnSaveEditRow.textContent = 'Checking…';

  try {
    const autoGenerateSlug = Boolean(els.chkAutoSlug?.checked);
    const ignoreMissingOptionalRefs = Boolean(els.chkIgnoreMissingRefs?.checked);
    const rowFilter = els.filterCol?.value
      ? { column: els.filterCol.value, operator: els.filterOp?.value || 'equals', value: els.filterVal?.value || '' }
      : null;

    const slugCol = state.mapping?.slug || '';
    const nameCol = state.mapping?.name || '';
    const slugCounts = {};
    for (const r of state.parsedRows || []) {
      let s = slugCol ? String(r.values?.[slugCol] ?? '').trim().toLowerCase() : '';
      if (!s && autoGenerateSlug && nameCol) {
        s = String(r.values?.[nameCol] ?? '')
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
      }
      if (s) slugCounts[s] = (slugCounts[s] || 0) + 1;
    }
    const duplicateSlugs = {};
    for (const [s, c] of Object.entries(slugCounts)) {
      if (c > 1) duplicateSlugs[s] = c;
    }

    const rowsToRecheck = [parsedRow];
    if (oldSlug) {
      for (const r of state.plan?.rows || []) {
        if (r.rowNumber !== editingRowNumber && r.slug === oldSlug) {
          const pr = (state.parsedRows || []).find((p) => p.rowNumber === r.rowNumber);
          if (pr) rowsToRecheck.push(pr);
        }
      }
    }

    const res = await api('/api/studio/preview-chunk', {
      method: 'POST',
      body: JSON.stringify({
        collectionId: state.collectionId,
        locale: state.locale,
        headers: state.headers,
        rows: rowsToRecheck,
        mapping: state.mapping,
        ignoreMissingOptionalRefs,
        autoGenerateSlug,
        transforms: state.transforms || {},
        rowFilter,
        duplicateSlugs
      })
    });

    const updatedByNum = new Map((res.chunk.rows || []).map((r) => [r.rowNumber, r]));
    state.plan.rows = (state.plan.rows || []).map((r) => updatedByNum.get(r.rowNumber) || r);

    const nextCounts = { create: 0, update: 0, unchanged: 0, conflict: 0, total: state.plan.rows.length };
    for (const r of state.plan.rows) {
      if (r.classification === 'Create') nextCounts.create++;
      else if (r.classification === 'Update') nextCounts.update++;
      else if (r.classification === 'Unchanged') nextCounts.unchanged++;
      else if (r.classification === 'Conflict') nextCounts.conflict++;
    }
    state.plan.counts = nextCounts;
    state.plan.canImport = nextCounts.conflict === 0 && nextCounts.create + nextCounts.update > 0;

    const updatedTarget = updatedByNum.get(editingRowNumber);
    closeEditRowModal();
    renderPreviewStep();
    announce(`Row ${editingRowNumber} updated: ${updatedTarget?.classification || 're-checked'}.`);
  } catch (err) {
    els.editRowError.textContent = err.message;
    els.editRowError.hidden = false;
  } finally {
    els.btnSaveEditRow.disabled = false;
    els.btnSaveEditRow.textContent = 'Save & Re-check';
  }
});
