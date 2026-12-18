// Right-hand Side Panel Apply Studio: keeps all résumé versions (base résumés
// + tailored variants) visible beside Smart Fill & Attach, adds quick-search
// role chips, best-fit switching, external Apply-page navigation, live
// attached-version & Applied/Follow-up summary, and the "Always open in Side
// Panel" toolbar preference. Uses strict textContent rendering only.
globalThis.LinearJobPopupApplyStudio = function createPopupApplyStudio(ctx) {
  const { extensionApi, state, elements, send, setStatus, openApp, openSection, loadResumes, markAppliedWithFollowUp } = ctx;
  const $ = (id) => document.getElementById(id);

  const MAX_RESUME_UPLOAD_BYTES = 25 * 1024 * 1024;
  const ALLOWED_RESUME_EXTENSIONS = /\.(pdf|docx|txt)$/i;
  let recommendedTop = null;
  let versionEntries = [];
  let uploadInFlight = false;

  const clip = (v, n = 60) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const shortDate = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime())
      ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(d)
      : '';
  };

  function canonicalUrlForCompare(raw) {
    try {
      const parsed = new URL(String(raw || '').trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      parsed.hash = '';
      parsed.search = '';
      parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
      return parsed.href.toLowerCase();
    } catch {
      return '';
    }
  }

  function bytesToBase64Chunked(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function buildVersionEntries() {
    const items = Array.isArray(state.resumes) ? state.resumes : [];
    const activeId = state.activeResumeId || '';
    const entries = [];
    for (const item of items) {
      if (!item?.id) continue;
      const orig = clip(item.originalFilename, 72);
      const source = /^(resume|seed)\.txt$/i.test(orig) ? '' : orig;
      const baseTitle = clip(item.name || item.title || source || 'Résumé', 64);
      const role = clip(item.targetRole || item.roleName || '', 40);
      entries.push({
        value: item.id,
        resumeId: item.id,
        variantId: '',
        label: baseTitle,
        chipLabel: clip(baseTitle, 26),
        role,
        isVariant: false,
        isActive: item.id === activeId || item.isActive === true,
      });
      for (const v of Array.isArray(item.variants) ? item.variants : []) {
        if (!v?.id) continue;
        const vTitle = clip(
          v.label || v.title || v.targetRole || v.jobCompany || v.targetCompany || 'Tailored Variant',
          64,
        );
        entries.push({
          value: `${item.id}::${v.id}`,
          resumeId: item.id,
          variantId: v.id,
          label: `${vTitle} (${baseTitle})`,
          chipLabel: clip(vTitle, 24),
          role: clip(v.targetRole || v.jobCompany || v.targetCompany || role, 40),
          isVariant: true,
          isActive: false,
        });
      }
    }
    versionEntries = entries;
    return entries;
  }

  function currentValue() {
    return String(state.resumeChoice || elements.resumeSelect?.value || state.activeResumeId || '').trim();
  }

  function currentEntry() {
    const val = currentValue();
    return versionEntries.find((e) => e.value === val) || versionEntries[0] || null;
  }

  function selectResume(value) {
    if (!value) return;
    state.resumeChoice = value;
    if (elements.resumeSelect) elements.resumeSelect.value = value;
    const quickSelect = $('applyResumeSelect');
    if (quickSelect) quickSelect.value = value;
    const entry = versionEntries.find((e) => e.value === value);
    if (elements.resumeSummary && entry) elements.resumeSummary.textContent = clip(entry.label, 28);
    if (state.lastAttachedResume && state.lastAttachedResume.value !== value) {
      state.lastAttachedResume = null;
    }
    renderResumeStudio();
  }

  function renderResumeStudio() {
    const studio = $('applyResumeStudio');
    if (!studio) return;
    const entries = buildVersionEntries();
    const quickSelect = $('applyResumeSelect');
    const searchInput = $('applyResumeSearch');
    const chipsWrap = $('applyResumeChips');
    const bestBtn = $('applyResumeBestFitBtn');
    const attachedPill = $('applyResumeAttachedPill');
    const uploadBtn = $('applyResumeUploadBtn');
    const hint = $('smartFillResumeHint');
    const fillBtn = $('smartFillAttachBtn');

    if (uploadBtn) {
      uploadBtn.disabled = !state.settings?.connected || uploadInFlight;
    }

    if (quickSelect) {
      quickSelect.replaceChildren();
      if (!state.settings?.connected) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Connect Linear Job to pick a résumé';
        quickSelect.append(opt);
        quickSelect.disabled = true;
      } else if (!entries.length) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No résumés yet — click Upload résumé';
        quickSelect.append(opt);
        quickSelect.disabled = true;
      } else {
        quickSelect.disabled = false;
        for (const e of entries) {
          const opt = document.createElement('option');
          opt.value = e.value;
          opt.textContent = `${e.isVariant ? '↳ ' : ''}${e.label}${e.isActive ? ' (Default)' : ''}`;
          quickSelect.append(opt);
        }
        const selected = currentValue();
        if (entries.some((e) => e.value === selected)) quickSelect.value = selected;
        else if (entries[0]) quickSelect.value = entries[0].value;
      }
    }

    const activeVal = quickSelect?.value || currentValue();
    if (searchInput) searchInput.hidden = entries.length <= 4;
    const q = searchInput?.value?.trim().toLowerCase() || '';
    const filtered = q
      ? entries.filter((e) => `${e.label} ${e.role}`.toLowerCase().includes(q))
      : entries;

    if (chipsWrap) {
      chipsWrap.replaceChildren();
      chipsWrap.hidden = !state.settings?.connected || !entries.length;
      for (const e of filtered.slice(0, 12)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'resume-chip';
        btn.dataset.value = e.value;
        btn.dataset.active = String(e.value === activeVal);
        const isBest = Boolean(recommendedTop?.resumeId && e.value === recommendedTop.resumeId);
        if (isBest) btn.dataset.best = 'true';
        btn.setAttribute('aria-pressed', String(e.value === activeVal));
        btn.title = e.role ? `${e.label} · ${e.role}` : e.label;
        btn.textContent = `${e.isVariant ? '↳ ' : ''}${e.chipLabel}${isBest ? ' ★' : ''}`;
        btn.addEventListener('click', () => selectResume(e.value));
        chipsWrap.append(btn);
      }
      if (filtered.length > 12) {
        const more = document.createElement('span');
        more.className = 'resume-chip-more';
        more.textContent = `+${filtered.length - 12} more — use filter`;
        chipsWrap.append(more);
      }
      if (q && !filtered.length) {
        const none = document.createElement('span');
        none.className = 'muted';
        none.textContent = 'No résumé versions match.';
        chipsWrap.append(none);
      }
    }

    if (bestBtn) {
      const topVal = recommendedTop?.resumeId || '';
      const showBest =
        Boolean(topVal) &&
        topVal !== activeVal &&
        entries.some((e) => e.value === topVal);
      bestBtn.hidden = !showBest;
      if (showBest) {
        const score = typeof recommendedTop.score === 'number' && recommendedTop.score > 0 ? ` · ${recommendedTop.score}%` : '';
        bestBtn.textContent = `Use best fit: ${clip(recommendedTop.title || 'Recommended', 26)}${score}`;
        bestBtn.onclick = () => selectResume(topVal);
      }
    }

    if (attachedPill) {
      const att = state.lastAttachedResume;
      attachedPill.hidden = !att?.label;
      if (att?.label) attachedPill.textContent = `Attached: ${clip(att.label, 52)}`;
    }

    const chosen = entries.find((e) => e.value === activeVal) || currentEntry();
    if (hint) {
      if (!state.settings?.connected) {
        hint.textContent = 'Pair with Linear Job to autofill your profile and attach your résumé.';
      } else if (!chosen) {
        hint.textContent = 'Upload a résumé in Linear Job to attach it in one click.';
      } else {
        hint.textContent = `Will attach: ${chosen.label} (PDF/DOCX matching form)`;
      }
    }
    if (fillBtn && chosen) {
      fillBtn.title = `Autofill profile, attach ${chosen.label}, and draft required answers`;
    }
  }

  function setResumeRecommendation(top) {
    recommendedTop = top && top.resumeId ? top : null;
    renderResumeStudio();
  }

  function clearResumeRecommendation() {
    setResumeRecommendation(null);
  }

  function markAttached(selection = {}) {
    const val = selection.resumeVariantId
      ? `${selection.resumeId}::${selection.resumeVariantId}`
      : selection.resumeId || currentValue();
    const entry = versionEntries.find((e) => e.value === val);
    state.lastAttachedResume = {
      value: val,
      resumeId: selection.resumeId || entry?.resumeId || '',
      resumeVariantId: selection.resumeVariantId || entry?.variantId || '',
      label: entry?.label || clip(selection.filename || 'Résumé', 40),
      attachedAt: new Date().toISOString(),
    };
    renderResumeStudio();
  }

  function renderExternalApplyButton() {
    const btn = $('openApplyUrlBtn');
    const roleBtn = $('roleOpenApplyBtn');
    const job = state.job;
    const rawApply = String(job?.applyUrl || '').trim();
    const currentUrl = String(job?.url || job?.canonicalUrl || '').trim();
    let safeApply = '';
    try {
      if (rawApply) {
        const parsed = new URL(rawApply);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') safeApply = parsed.href;
      }
    } catch {
      safeApply = '';
    }
    const show = Boolean(
      safeApply && canonicalUrlForCompare(safeApply) !== canonicalUrlForCompare(currentUrl),
    );
    for (const el of [btn, roleBtn]) {
      if (!el) continue;
      el.hidden = !show;
      el.dataset.applyUrl = safeApply;
    }
  }

  function renderAppliedState() {
    renderExternalApplyButton();
    const bar = $('quickApplyFollowUpBar');
    const logRow = $('quickApplyLogRow');
    const card = $('quickAppliedCard');
    const textEl = $('quickAppliedSummary');
    const openBtn = $('quickOpenLinearJobBtn');
    if (!bar) return;
    const hasJob = Boolean(state.job);
    bar.hidden = !hasJob;
    if (!hasJob) return;

    const app = state.application || null;
    const appliedStatuses = new Set(['applied', 'interviewing', 'offer', 'accepted']);
    const isApplied = appliedStatuses.has(state.currentStatus);
    const logLabel = $('quickApplyLogLabel');
    if (logLabel) logLabel.textContent = isApplied ? 'Update follow-up' : 'Submitted?';
    if (logRow) logRow.hidden = false;
    if (card) card.hidden = !isApplied;
    if (!isApplied || !textEl) return;

    const parts = [];
    const when = shortDate(app?.appliedAt);
    parts.push(when ? `Applied ${when}` : 'Applied');
    const follow = shortDate(app?.nextFollowUpAt);
    if (follow) parts.push(`Follow up ${follow}`);
    const resumeUsed =
      (app?.resumeId ? versionEntries.find((e) => e.value === (app.resumeVariantId ? `${app.resumeId}::${app.resumeVariantId}` : app.resumeId))?.chipLabel : '') ||
      clip(state.lastAttachedResume?.label || '', 26).replace(/\s*\([^)]*$/, '') ||
      (app?.resumeVariantId ? 'Tailored résumé' : app?.resumeId ? 'Résumé logged' : '');
    if (resumeUsed) parts.push(clip(resumeUsed, 26));
    textEl.textContent = parts.join(' · ');
    if (openBtn) {
      openBtn.disabled = !app?.id && !state.settings?.connected;
    }
  }

  async function syncSidePanelPref() {
    const toggle = $('sidePanelDefaultToggle');
    if (!toggle) return;
    try {
      const res = await send('getSidePanelPref');
      const enabled = res?.enabled === true;
      toggle.setAttribute('aria-checked', String(enabled));
      toggle.textContent = enabled ? 'On' : 'Off';
    } catch {
      // Keep default Off display.
    }
  }

  function openExternalApplyUrl(btn) {
    const target = btn?.dataset?.applyUrl || '';
    if (!target) return;
    extensionApi.tabs?.create?.({ url: target, active: true });
    openSection?.('apply');
    setStatus('Opened application page — ready to Fill & Attach.', 'ok');
  }

  function hideUploadNotice() {
    const notice = $('applyResumeUploadNotice');
    const msgEl = $('applyResumeUploadMsg');
    const aiBtn = $('applyResumeAiKeysBtn');
    if (notice) notice.hidden = true;
    if (msgEl) msgEl.textContent = '';
    if (aiBtn) aiBtn.hidden = true;
  }

  function showUploadError(message) {
    const text = String(message || 'Could not upload résumé.');
    const needsAiKey = /ai\s*provider|api\s*key|no\s*ai\s*key|open\s*ai|anthropic|gemini|llm/i.test(text);
    const notice = $('applyResumeUploadNotice');
    const msgEl = $('applyResumeUploadMsg');
    const aiBtn = $('applyResumeAiKeysBtn');
    if (notice && msgEl) {
      msgEl.textContent = needsAiKey
        ? `${text} Add an AI key in Linear Jobs to finish parsing.`
        : text;
      if (aiBtn) aiBtn.hidden = !needsAiKey;
      notice.hidden = false;
    }
    setStatus(text, 'err');
  }

  async function handleResumeFileSelected(file) {
    if (!file || uploadInFlight) return;
    hideUploadNotice();
    if (!state.settings?.connected) {
      setStatus('Connect Linear Job first to upload a résumé.', 'warn');
      return;
    }
    const name = String(file.name || '').trim();
    if (!name || !ALLOWED_RESUME_EXTENSIONS.test(name)) {
      showUploadError('Choose a PDF, DOCX, or TXT résumé file.');
      return;
    }
    const size = Number(file.size || 0);
    if (size <= 0) {
      showUploadError('The selected résumé file is empty.');
      return;
    }
    if (size > MAX_RESUME_UPLOAD_BYTES) {
      showUploadError('Résumé files must be 25 MB or smaller.');
      return;
    }
    uploadInFlight = true;
    const uploadBtn = $('applyResumeUploadBtn');
    if (uploadBtn) uploadBtn.disabled = true;
    setStatus('Uploading résumé…');
    try {
      const buffer = await file.arrayBuffer();
      const base64 = bytesToBase64Chunked(new Uint8Array(buffer));
      const title = clip(name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), 120);
      const res = await send('uploadResume', {
        filename: name,
        mimeType: file.type || '',
        base64,
        ...(title ? { title } : {}),
      });
      const newId = String(res?.id || res?.resume?.id || '').trim();
      await loadResumes?.();
      if (newId) {
        selectResume(newId);
      } else {
        renderResumeStudio();
      }
      setStatus('Uploaded & ready to attach.', 'ok');
    } catch (err) {
      showUploadError(err?.message || 'Could not upload résumé.');
    } finally {
      uploadInFlight = false;
      if (uploadBtn) uploadBtn.disabled = !state.settings?.connected;
    }
  }

  function bindEvents() {
    $('applyResumeSelect')?.addEventListener('change', (e) => selectResume(e.target.value));
    $('applyResumeSearch')?.addEventListener('input', () => renderResumeStudio());
    $('applyResumeUploadBtn')?.addEventListener('click', () => {
      const input = $('applyResumeFileInput');
      if (!input || uploadInFlight || !state.settings?.connected) return;
      input.value = '';
      input.click?.();
    });
    $('applyResumeFileInput')?.addEventListener('change', (e) => {
      const file = e.target?.files?.[0] || null;
      void handleResumeFileSelected(file);
    });
    $('applyResumeAiKeysBtn')?.addEventListener('click', () => {
      openApp('/settings#ai-keys').catch(() => {});
    });
    $('applyResumeManageBtn')?.addEventListener('click', () => {
      const id = (currentValue() || '').split('::')[0];
      openApp(id ? `/resumes?view=editor&resume=${encodeURIComponent(id)}` : '/resumes').catch(() => {});
    });
    $('openApplyUrlBtn')?.addEventListener('click', (e) => openExternalApplyUrl(e.currentTarget));
    $('roleOpenApplyBtn')?.addEventListener('click', (e) => openExternalApplyUrl(e.currentTarget));
    $('quickOpenLinearJobBtn')?.addEventListener('click', () => {
      const id = state.application?.id;
      openApp(id ? `/pipeline?app=${encodeURIComponent(id)}` : '/pipeline').catch(() => {});
    });
    $('markAppliedCustomBtn')?.addEventListener('click', () => {
      const raw = $('quickFollowUpDate')?.value || '';
      if (!raw) {
        setStatus('Pick a follow-up date first, or click +3d / +7d.', 'warn');
        return;
      }
      const parsed = new Date(`${raw}T09:00:00`);
      if (Number.isNaN(parsed.getTime())) {
        setStatus('Enter a valid follow-up date.', 'warn');
        return;
      }
      markAppliedWithFollowUp?.(null, parsed.toISOString());
    });
    $('sidePanelDefaultToggle')?.addEventListener('click', async () => {
      const toggle = $('sidePanelDefaultToggle');
      const next = toggle?.getAttribute('aria-checked') !== 'true';
      try {
        await send('setSidePanelPref', { enabled: next });
        toggle?.setAttribute('aria-checked', String(next));
        if (toggle) toggle.textContent = next ? 'On' : 'Off';
        setStatus(
          next
            ? 'Job Companion will open docked on the right-hand Side Panel.'
            : 'Job Companion will open as a toolbar popup.',
          'ok',
        );
      } catch (err) {
        setStatus(err?.message || 'Could not update Side Panel preference.', 'err');
      }
    });
  }

  function syncApplyStudio() {
    renderResumeStudio();
    renderAppliedState();
    void syncSidePanelPref();
  }

  bindEvents();
  syncApplyStudio();
  return {
    syncApplyStudio,
    syncResumes: renderResumeStudio,
    setResumeRecommendation,
    clearResumeRecommendation,
    markAttached,
    renderAppliedState,
    syncSidePanelPref,
  };
};
