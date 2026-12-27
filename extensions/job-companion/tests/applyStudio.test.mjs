import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createMessageAuthorizer } from '../background-auth.js';
import '../popup-apply-studio.js';

vm.runInThisContext(readFileSync(new URL('../popup-helpers.js', import.meta.url), 'utf8'));

function makeEl(tag = 'div', id = '') {
  const listeners = {};
  const attrs = {};
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className: '',
    textContent: '',
    value: '',
    title: '',
    hidden: false,
    disabled: false,
    dataset: {},
    children,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatch(type, ev = {}) { return Promise.all((listeners[type] || []).map((fn) => fn({ currentTarget: el, target: el, ...ev }))); },
    append(...nodes) { children.push(...nodes); },
    replaceChildren(...nodes) { children.length = 0; children.push(...nodes); },
    querySelectorAll: () => [],
  };
  return el;
}

/** As in Chrome: a select without a chosen option takes the first one it is given. */
function makeSelect(id) {
  const el = makeEl('select', id);
  let value = '';
  const { append, replaceChildren } = el;
  Object.defineProperty(el, 'value', {
    get: () => value,
    set: (next) => {
      value = el.children.some((option) => option.value === next) ? next : '';
    },
  });
  el.append = (...options) => {
    append(...options);
    value ||= el.children[0]?.value || '';
  };
  el.replaceChildren = (...options) => {
    value = '';
    replaceChildren(...options);
    value = el.children[0]?.value || '';
  };
  return el;
}

test('the résumé on the application comes first, then the main one, never the first in the list', async () => {
  const prevDoc = globalThis.document;
  const ids = {};
  for (const id of ['applyResumeStudio', 'applyResumeChips', 'smartFillResumeHint', 'smartFillAttachBtn'])
    ids[id] = makeEl('div', id);
  ids.applyResumeSelect = makeSelect('applyResumeSelect');
  try {
    globalThis.document = {
      getElementById: (id) => ids[id] || null,
      createElement: (tag) => makeEl(tag),
    };
    const state = {
      settings: { connected: true },
      currentStatus: 'untracked',
      job: { title: 'Nurse', url: 'https://jobs.test/1' },
      application: null,
      activeResumeId: 'main',
      resumes: [
        { id: 'newest', title: 'Newest' },
        { id: 'main', title: 'Main', variants: [{ id: 'icu', label: 'ICU' }] },
      ],
    };
    const studio = globalThis.LinearJobPopupApplyStudio({
      extensionApi: {},
      state,
      elements: { applyResumeSelect: ids.applyResumeSelect },
      send: async () => ({}),
      setStatus: () => {},
    });
    const shown = () => [
      ids.applyResumeSelect.value,
      ids.smartFillResumeHint.textContent.replace(/^Will attach: | \(PDF.*$/g, ''),
    ];
    const defaults = () =>
      ids.applyResumeSelect.children
        .filter((option) => /\(Default\)$/.test(option.textContent))
        .map((option) => option.value);
    assert.deepEqual(shown(), ['main', 'Main']);
    assert.deepEqual(defaults(), ['main']);

    studio.setResumeRecommendation({ resumeId: 'newest', title: 'Newest' });
    assert.deepEqual(shown(), ['main', 'Main'], 'the best fit waits for its button');

    state.activeResumeVariantId = 'icu';
    studio.syncResumes();
    assert.deepEqual(shown(), ['main::icu', 'ICU (Main)']);
    assert.deepEqual(defaults(), ['main::icu']);
    assert.deepEqual(chosenResume(state), {}, 'nothing was picked, so nothing is recorded');

    state.application = { id: 'app-1', resumeId: 'newest', resumeVariantId: null };
    studio.renderAppliedState();
    assert.deepEqual(shown(), ['newest', 'Newest']);

    await ids.applyResumeChips.children[1].dispatch('click');
    assert.deepEqual(shown(), ['main', 'Main']);
    assert.deepEqual(chosenResume(state), { resumeId: 'main', resumeChosen: true });
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Apply Studio syncs all résumé versions + tailored variants, filters, recommends best fit, and logs attached state', async () => {
  const prevDoc = globalThis.document;
  const ids = {};
  for (const id of [
    'applyResumeStudio', 'applyResumeSelect', 'applyResumeSearch', 'applyResumeChips',
    'applyResumeBestFitBtn', 'applyResumeAttachedPill', 'smartFillResumeHint', 'smartFillAttachBtn',
    'applyResumeManageBtn', 'openApplyUrlBtn',
    'quickApplyFollowUpBar', 'quickApplyLogRow', 'quickAppliedCard', 'quickAppliedSummary',
    'quickOpenLinearJobBtn', 'quickFollowUpDate', 'markAppliedCustomBtn', 'sidePanelDefaultToggle',
  ]) ids[id] = makeEl('div', id);
  ids.applyResumeSelect = makeSelect('applyResumeSelect');

  try {
    globalThis.document = {
      getElementById: (id) => ids[id] || null,
      createElement: (tag) => makeEl(tag),
    };
    const openedTabs = [];
    const openedApp = [];
    const customCalls = [];
    const sent = [];
    const elements = { applyResumeSelect: ids.applyResumeSelect };
    const state = {
      settings: { connected: true },
      currentStatus: 'saved',
      job: {
        title: 'Staff Backend Engineer',
        company: 'Acme',
        url: 'https://linkedin.com/jobs/123',
        applyUrl: 'https://boards.greenhouse.io/acme/jobs/123',
      },
      application: { id: 'app-1' },
      activeResumeId: 'res-1',
      resumes: [
        {
          id: 'res-1',
          title: 'Backend Go Resume',
          targetRole: 'Backend Engineer',
          isActive: true,
          variants: [
            { id: 'var-acme', title: 'Acme Distributed Variant', targetCompany: 'Acme' },
            { id: 'var-staff', title: 'Staff Platform Variant', targetRole: 'Staff Engineer' },
          ],
        },
        { id: 'res-2', title: 'Full-Stack React Resume', targetRole: 'Full-Stack' },
        { id: 'res-3', title: 'AI ML Engineer Resume', targetRole: 'Machine Learning' },
      ],
    };
    const studio = globalThis.LinearJobPopupApplyStudio({
      extensionApi: { tabs: { create: (opts) => openedTabs.push(opts) } },
      state,
      elements,
      send: async (action, payload) => {
        sent.push({ action, payload });
        if (action === 'getSidePanelPref') return { enabled: true };
        if (action === 'setSidePanelPref') return { enabled: payload.enabled };
        return {};
      },
      setStatus: () => {},
      openApp: async (sub) => openedApp.push(sub),
      openSection: () => {},
      markAppliedWithFollowUp: (days, iso) => customCalls.push({ days, iso }),
    });

    await new Promise((r) => setTimeout(r, 5));
    assert.equal(ids.sidePanelDefaultToggle.getAttribute('aria-checked'), 'true');
    // 5 versions total (3 base + 2 variants) -> search box visible and all 5 chips shown.
    assert.equal(ids.applyResumeSearch.hidden, false);
    assert.equal(ids.applyResumeChips.children.length, 5);
    assert.equal(ids.openApplyUrlBtn.hidden, false);

    // Filter by ML -> narrows chips cleanly.
    ids.applyResumeSearch.value = 'machine';
    studio.syncResumes();
    assert.equal(ids.applyResumeChips.children.length, 1);
    assert.match(ids.applyResumeChips.children[0].textContent, /AI ML/);

    // Clear filter and switch via Best Fit recommendation button.
    ids.applyResumeSearch.value = '';
    studio.setResumeRecommendation({ resumeId: 'res-1::var-acme', title: 'Acme Distributed Variant', score: 94 });
    assert.equal(ids.applyResumeBestFitBtn.hidden, false);
    ids.applyResumeBestFitBtn.onclick();
    assert.equal(state.resumeChoice, 'res-1::var-acme');
    assert.equal(ids.applyResumeSelect.value, 'res-1::var-acme');
    assert.match(ids.smartFillResumeHint.textContent, /Acme Distributed Variant/);

    // Mark attached -> shows green pill, and applied card displays date + follow-up + version.
    studio.markAttached({ resumeId: 'res-1', resumeVariantId: 'var-acme' });
    assert.equal(ids.applyResumeAttachedPill.hidden, false);
    assert.match(ids.applyResumeAttachedPill.textContent, /Acme Distributed Variant/);

    state.currentStatus = 'applied';
    state.application = {
      id: 'app-1',
      appliedAt: '2026-12-18T12:00:00Z',
      nextFollowUpAt: '2026-12-21T09:00:00Z',
      resumeId: 'res-1',
      resumeVariantId: 'var-acme',
    };
    studio.renderAppliedState();
    assert.equal(ids.quickAppliedCard.hidden, false);
    assert.match(ids.quickAppliedSummary.textContent, /Applied/);
    assert.match(ids.quickAppliedSummary.textContent, /Follow up/);
    assert.match(ids.quickAppliedSummary.textContent, /Acme Distributed/);

    await ids.quickOpenLinearJobBtn.dispatch('click');
    assert.deepEqual(openedApp, ['/pipeline?app=app-1']);

    await ids.openApplyUrlBtn.dispatch('click');
    assert.equal(openedTabs[0].url, 'https://boards.greenhouse.io/acme/jobs/123');

    ids.quickFollowUpDate.value = '2026-12-24';
    await ids.markAppliedCustomBtn.dispatch('click');
    assert.equal(customCalls.length, 1);
    assert.match(customCalls[0].iso, /^2026-12-24T/);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('getSidePanelPref and setSidePanelPref remain strictly privileged', () => {
  const auth = createMessageAuthorizer({
    extensionApi: { runtime: { id: 'ext-id', getURL: () => 'chrome-extension://ext-id/' } },
    isTrustedWorkspaceSenderUrl: () => true,
  });
  for (const action of ['getSidePanelPref', 'setSidePanelPref']) {
    assert.deepEqual(
      auth({ action }, { id: 'ext-id', frameId: 0, url: 'https://linearbits.com/jobs', tab: { id: 1, url: 'https://linearbits.com/jobs' } }),
      { ok: false, error: 'Unauthorized sender.' },
    );
    assert.equal(
      auth({ action }, { id: 'ext-id', frameId: 0, url: 'chrome-extension://ext-id/popup.html' }),
      null,
    );
  }
});

test('Apply Studio handles upload from 0 résumés, selects new ID, shows AI-key action on error, and resolves v.label', async () => {
  const prevDoc = globalThis.document;
  const ids = {};
  for (const id of [
    'applyResumeStudio', 'applyResumeSelect', 'applyResumeSearch', 'applyResumeChips',
    'applyResumeBestFitBtn', 'applyResumeAttachedPill', 'smartFillResumeHint', 'smartFillAttachBtn',
    'applyResumeUploadBtn', 'applyResumeFileInput', 'applyResumeUploadNotice', 'applyResumeUploadMsg',
    'applyResumeAiKeysBtn', 'applyResumeManageBtn', 'openApplyUrlBtn',
    'quickApplyFollowUpBar', 'quickApplyLogRow', 'quickApplyLogLabel', 'quickAppliedCard', 'quickAppliedSummary',
    'quickOpenLinearJobBtn', 'quickFollowUpDate', 'markAppliedCustomBtn', 'sidePanelDefaultToggle',
  ]) ids[id] = makeEl('div', id);
  ids.applyResumeSelect = makeSelect('applyResumeSelect');

  try {
    globalThis.document = {
      getElementById: (id) => ids[id] || null,
      createElement: (tag) => makeEl(tag),
    };
    const statuses = [];
    const openedApp = [];
    let uploadMode = 'ok';
    const elements = { applyResumeSelect: ids.applyResumeSelect };
    const state = {
      settings: { connected: true },
      currentStatus: 'saved',
      job: {
        title: 'Backend Engineer',
        company: 'Acme',
        url: 'https://boards.greenhouse.io/acme/jobs/1/?utm_source=x',
        applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      },
      application: null,
      activeResumeId: '',
      resumes: [],
    };
    const studio = globalThis.LinearJobPopupApplyStudio({
      extensionApi: { tabs: { create: () => {} } },
      state,
      elements,
      loadResumes: async () => {
        state.resumes = [
          {
            id: 'res-uploaded',
            title: 'Ada CV',
            variants: [{ id: 'var-1', label: 'Staff Backend Label', jobCompany: 'Stripe' }],
          },
        ];
        state.activeResumeId = 'res-uploaded';
      },
      send: async (action) => {
        if (action === 'getSidePanelPref') return { enabled: false };
        if (action === 'uploadResume') {
          if (uploadMode === 'aikey') throw new Error('No AI provider API key configured');
          return { id: 'res-uploaded', resume: { id: 'res-uploaded' } };
        }
        return {};
      },
      setStatus: (msg, kind) => statuses.push({ msg, kind }),
      openApp: async (sub) => openedApp.push(sub),
      openSection: () => {},
      markAppliedWithFollowUp: () => {},
    });

    // Starts with 0 résumés: upload remains enabled, canonical URL matches so Open Apply stays hidden.
    assert.equal(ids.applyResumeUploadBtn.disabled, false);
    assert.equal(ids.openApplyUrlBtn.hidden, true);
    assert.equal(ids.quickApplyLogLabel.textContent, 'Submitted?');

    // Successful upload refreshes list, selects new ID, shows ok status, and resolves v.label.
    const pdfFile = {
      name: 'Ada_CV.pdf',
      type: 'application/pdf',
      size: 12,
      arrayBuffer: async () => new TextEncoder().encode('%PDF-1.4 hi!').buffer,
    };
    await ids.applyResumeFileInput.dispatch('change', { target: { files: [pdfFile] } });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(state.resumeChoice, 'res-uploaded');
    assert.equal(ids.applyResumeSelect.value, 'res-uploaded');
    assert.equal(statuses.at(-1).msg, 'Uploaded & ready to attach.');
    assert.equal(ids.applyResumeChips.children.some((c) => c.textContent.includes('Staff Backend Label')), true);

    // Recommendation clears cleanly on job switch.
    studio.setResumeRecommendation({ resumeId: 'res-uploaded::var-1', title: 'Staff Backend Label', score: 91 });
    assert.equal(ids.applyResumeBestFitBtn.hidden, false);
    studio.clearResumeRecommendation();
    assert.equal(ids.applyResumeBestFitBtn.hidden, true);

    // Applied state changes label to Update follow-up.
    state.currentStatus = 'applied';
    studio.renderAppliedState();
    assert.equal(ids.quickApplyLogLabel.textContent, 'Update follow-up');

    // AI key error surfaces Open AI keys button linking to /settings#ai-keys.
    uploadMode = 'aikey';
    await ids.applyResumeFileInput.dispatch('change', { target: { files: [pdfFile] } });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ids.applyResumeUploadNotice.hidden, false);
    assert.equal(ids.applyResumeAiKeysBtn.hidden, false);
    await ids.applyResumeAiKeysBtn.dispatch('click');
    assert.deepEqual(openedApp, ['/settings#ai-keys']);
  } finally {
    globalThis.document = prevDoc;
  }
});
