// Pure DOM autofill routine, injected into the page via chrome.scripting.
// Helper registrars are attached via fillFormFromVault.pageDeps and injected
// ahead of fillFormFromVault by executeScriptWithDeps (and bootstrapped at ESM
// import time for direct Node/Vitest execution).
import { bootstrapPageDeps } from './page-deps.js';
import { registerAtsRegistry } from './ats-registry.js';
import { registerDomPrimitives } from './dom-primitives.js';
import { registerFieldWidgets } from './field-widgets.js';
import { registerFieldEngine } from './field-engine.js';
import { registerSectionFiller } from './fill-sections.js';
import { registerFormAssist } from './fill-assist.js';
import { registerFillAtsMapsPrimary } from './fill-ats-maps-primary.js';
import { registerFillAtsMapsExtended } from './fill-ats-maps-extended.js';
import { registerFillMatching } from './fill-matching.js';
import { registerFillDomOps } from './fill-dom-ops.js';
import { registerFillPassMapped } from './fill-pass-mapped.js';
import { registerFillPassGeneric } from './fill-pass-generic.js';

// Declared support level per provider, so the popup can say what will happen
// before the user clicks Autofill.
//   full        — core fields + screening answers + document attachment hints
//   core        — identity, contact, location, work authorization, links, resume
//   best-effort — legacy/opaque markup; identity + contact only, may miss fields
export const PROVIDER_SUPPORT = {
  greenhouse: 'full',
  lever: 'full',
  ashby: 'full',
  smartrecruiters: 'full',
  workable: 'full',
  workday: 'core',
  icims: 'core',
  taleo: 'best-effort',
  ziprecruiter: 'core',
  glassdoor: 'core',
  indeed: 'core',
  breezy: 'full',
  bamboohr: 'full',
  rippling: 'full',
  gem: 'full',
  jobvite: 'core',
  jazzhr: 'full',
  recruitee: 'full',
  personio: 'full',
  pinpoint: 'full',
  dover: 'full',
  successfactors: 'core',
};

// Where a coverage-telemetry counter object lives in extension-local storage.
// Only per-provider selector hit-rate integers are stored — never page content.
export const COVERAGE_STORAGE_KEY = 'jobs:autofill:coverage';

/**
 * Fills empty, matching form fields from the vault.
 *
 * @param {object} vault vault fields, plus `answers` [{question, answer}]
 * @param {string} [href] page URL (injectable for tests)
 * @param {object} [report] optional out-param receiving `{ provider, support, coverage, fields }`
 * @returns {Promise<number|object|boolean>} how many fields were filled (or probe/preview object)
 */
export async function fillFormFromVault(vault, href, report) {
  const ns = globalThis.__ljPage || {};
  const probeOnly = vault === null;
  vault = vault && typeof vault === 'object' ? vault : {};
  const aiApplyCoreOnly = vault.aiApplyCoreOnly === true;
  const expectedPageUrl = aiApplyCoreOnly ? vault.aiApplyExpectedUrl : vault.expectedPageUrl;
  const documentCommand =
    Array.isArray(vault.attachFiles) ||
    Array.isArray(vault.fieldAnswers) ||
    typeof vault.focusFieldKey === 'string';
  const sameDocumentHref = (expected, actual) => {
    if (typeof expected !== 'string' || typeof actual !== 'string' || !expected || !actual)
      return false;
    if (expected === actual) return true;
    try {
      const a = new URL(expected);
      const b = new URL(actual);
      a.hash = '';
      b.hash = '';
      return a.toString() === b.toString();
    } catch {
      return false;
    }
  };
  if (
    (aiApplyCoreOnly || documentCommand || typeof expectedPageUrl === 'string') &&
    (typeof location === 'undefined' || !sameDocumentHref(expectedPageUrl, location.href))
  ) {
    return -1;
  }

  const url = (href || (typeof location !== 'undefined' ? location.href : '') || '').toLowerCase();
  let pageUrl = null;
  try {
    pageUrl = new URL(url);
  } catch {
    pageUrl = null;
  }
  const knownAts = Boolean(pageUrl && ns.isKnownAtsHost(pageUrl.hostname));
  const fe = ns.createFieldEngine({ idleMs: 250, maxMs: 2500, knownAts });

  if (vault.probeSuccess === true) {
    return {
      success: Boolean(fe.confirmationText()),
      pageUrl: typeof location === 'undefined' ? '' : location.href,
    };
  }

  const matcher = ns.createFillMatcher({ vault, aiApplyCoreOnly, fe });
  const domOps = ns.createFillDomOps({ vault, fe, matcher, pageUrl, knownAts, probeOnly });
  if (probeOnly) return domOps.applicationScopes.length > 0;
  if (!domOps.applicationScopes.length) return documentCommand ? { remaining: [] } : 0;

  const assist = ns.createFormAssist({
    fe,
    scopes: () => domOps.applicationScopes,
    allowed: domOps.allowedControl,
    previewed: (el) => domOps.previewedElements.has(el),
    selectEmpty: domOps.selectEmpty,
    consent: (text) => matcher.consentRe.test(text),
    highlight: domOps.highlight,
    text: async (el, value, meta) => {
      domOps.setMeta(meta);
      if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
        return !String(el.textContent || '').trim() && domOps.setContentEditable(el, value);
      }
      return domOps.fillable(el) && domOps.isEmpty(el) && domOps.setValue(el, value);
    },
    select: async (el, text, meta) => {
      domOps.setMeta(meta);
      return domOps.selectEmpty(el) && domOps.setSelect(el, text);
    },
    radio: async (group, el, label, meta) => {
      domOps.setMeta({ ...meta, labelOverride: fe.clip(fe.groupQuestion(group), 80) });
      return domOps.commitRadio(group, el, label);
    },
    check: async (el, meta) => {
      domOps.setMeta(meta);
      return domOps.setCheckbox(el);
    },
    listbox: (el, value, meta, pick) => domOps.runListbox(el, value, meta, pick),
    attached: (el) => domOps.undoEntries.push({ kind: 'files', el }),
  });

  if (typeof vault.focusFieldKey === 'string')
    return { focused: assist.focus(vault.focusFieldKey) };
  if (Array.isArray(vault.attachFiles)) {
    const fields = assist.attach(vault.attachFiles, String(vault.attachFieldKey || ''));
    domOps.finishUndo();
    return {
      attached: fields.map((item) => item.role),
      fields,
      remaining: assist.remaining(),
      undoAvailable: domOps.undoEntries.length > 0,
    };
  }
  if (Array.isArray(vault.fieldAnswers)) {
    const results = await assist.answer(vault.fieldAnswers);
    domOps.finishUndo();
    return {
      results,
      count: results.filter((item) => item.status === 'filled').length,
      remaining: assist.remaining(),
      undoAvailable: domOps.undoEntries.length > 0,
    };
  }

  const outcomes = [];
  const coverage = {
    mapped: 0,
    resolved: 0,
    filled: 0,
    skipped: 0,
    notFound: 0,
    consent: 0,
    attach: 0,
    generic: 0,
  };
  const state = {
    filled: 0,
    outcomes,
    coverage,
    note: (base, status) => {
      outcomes.push({ ...base, status });
    },
    customFilled: new Set(),
    mapClaimed: new Set(),
    sectionClaimed: new Set(),
  };

  const atsMaps = [...(ns.fillAtsMapsPrimary || []), ...(ns.fillAtsMapsExtended || [])];
  const { ats } = await ns.runFillMappedPasses({
    vault,
    href,
    url,
    aiApplyCoreOnly,
    atsMaps,
    fe,
    matcher,
    domOps,
    state,
    createSectionFiller: ns.createSectionFiller,
  });
  await ns.runFillGenericPasses({ vault, aiApplyCoreOnly, fe, matcher, domOps, state });

  domOps.restorePreservedSelects();
  domOps.replaceUndo();
  const remaining = assist.remaining();

  if (report && typeof report === 'object') {
    report.provider = ats ? ats.name : null;
    report.support = ats ? ats.support : knownAts ? 'core' : null;
    report.coverage = { ...coverage };
    report.fields = outcomes;
    report.dryRun = domOps.dryRun;
    report.preview = domOps.previewItems;
    report.undoAvailable = !domOps.dryRun && domOps.undoEntries.length > 0;
    report.remaining = remaining;
  }

  // Coverage telemetry, local only. The key mirrors COVERAGE_STORAGE_KEY.
  if (ats && !domOps.dryRun) {
    try {
      const api =
        (typeof chrome !== 'undefined' &&
          chrome &&
          chrome.storage &&
          chrome.storage.local &&
          chrome) ||
        (typeof browser !== 'undefined' &&
          browser &&
          browser.storage &&
          browser.storage.local &&
          browser) ||
        null;
      if (api) {
        const key = 'jobs:autofill:coverage';
        const providerId = ats.id || ats.name;
        Promise.resolve(api.storage.local.get(key))
          .then((stored) => {
            const all = (stored && stored[key]) || {};
            const prev = all[providerId] || { runs: 0, mapped: 0, resolved: 0, filled: 0 };
            all[providerId] = {
              runs: prev.runs + 1,
              mapped: prev.mapped + coverage.mapped,
              resolved: prev.resolved + coverage.resolved,
              filled: prev.filled + coverage.filled + coverage.generic,
            };
            return api.storage.local.set({ [key]: all });
          })
          .catch(() => {});
      }
    } catch {
      // Telemetry must never break a fill.
    }
  }

  if (vault.returnPreview === true) {
    return {
      count: state.filled,
      pageUrl: typeof location === 'undefined' ? '' : location.href,
      provider: ats ? ats.name : null,
      providerId: ats ? ats.id : null,
      support: ats ? ats.support : knownAts ? 'core' : null,
      coverage: { ...coverage },
      fields: outcomes,
      dryRun: domOps.dryRun,
      preview: domOps.previewItems,
      undoAvailable: !domOps.dryRun && domOps.undoEntries.length > 0,
      remaining,
    };
  }

  return state.filled;
}

fillFormFromVault.pageDeps = [
  registerAtsRegistry,
  registerDomPrimitives,
  registerFieldWidgets,
  registerFieldEngine,
  registerSectionFiller,
  registerFormAssist,
  registerFillAtsMapsPrimary,
  registerFillAtsMapsExtended,
  registerFillMatching,
  registerFillDomOps,
  registerFillPassMapped,
  registerFillPassGeneric,
];
bootstrapPageDeps(fillFormFromVault.pageDeps);

/**
 * Reverts the most recent `fillFormFromVault` execution in the current page
 * context. Self-contained so `chrome.scripting.executeScript({ func: undoLastAutofill })`
 * works without external module bindings.
 */
export async function undoLastAutofill() {
  const entries = Array.isArray(globalThis.__linearJobAutofillUndo)
    ? globalThis.__linearJobAutofillUndo.slice().reverse()
    : [];
  globalThis.__linearJobAutofillUndo = [];
  if (!entries.length) return { restored: 0, left: 0 };

  const setNative = (el, prop, value) => {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
    if (setter) setter.call(el, value);
    else el[prop] = value;
  };

  // The box a combobox shows its choice in, beside the input that only holds typed text.
  const shownChoice = (el) => {
    const box =
      el.parentElement?.closest(
        '[class*="select__control" i], [class*="select__container" i], [class*="select-container" i], [class*="combobox" i]',
      ) ||
      el.parentElement?.closest('[class*="select" i]') ||
      el.parentElement;
    return {
      box,
      shown: Boolean(
        box?.querySelector(
          '[class*="single-value" i], [class*="multi-value" i], [class*="singleValue" i]',
        ),
      ),
    };
  };
  const press = (el, type, init) =>
    el.dispatchEvent(
      new (type.startsWith('key') ? KeyboardEvent : MouseEvent)(type, {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  const clearChoice = async (el) => {
    for (const how of ['button', 'key']) {
      const { box, shown } = shownChoice(el);
      if (!shown) return true;
      const button = box.querySelector(
        '[class*="clear-indicator" i], [class*="clearIndicator" i], button[aria-label*="clear" i]',
      );
      if (how === 'button' && button) {
        press(button, 'mousedown', { button: 0 });
        press(button, 'mouseup', { button: 0 });
        button.click?.();
      } else if (how === 'key') {
        el.focus?.();
        press(el, 'keydown', { key: 'Backspace', code: 'Backspace', keyCode: 8 });
        press(el, 'keyup', { key: 'Backspace', code: 'Backspace', keyCode: 8 });
        el.blur?.();
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return !shownChoice(el).shown;
  };

  let restored = 0;
  let left = 0;
  for (const entry of entries) {
    try {
      if (entry.kind === 'value' && entry.el?.isConnected !== false) {
        setNative(entry.el, 'value', entry.prevValue ?? '');
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'listbox' && entry.el?.isConnected !== false) {
        setNative(entry.el, 'value', entry.prevValue ?? '');
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        if (await clearChoice(entry.el)) restored += 1;
        else left += 1;
      } else if (entry.kind === 'contenteditable' && entry.el?.isConnected !== false) {
        entry.el.textContent = entry.prevValue ?? '';
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'select' && entry.el?.isConnected !== false) {
        setNative(entry.el, 'value', entry.prevValue ?? '');
        if (typeof entry.prevSelectedIndex === 'number') {
          entry.el.selectedIndex = entry.prevSelectedIndex;
        }
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'files' && entry.el?.isConnected !== false) {
        entry.el.files = new DataTransfer().files;
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'radio' && Array.isArray(entry.states)) {
        for (const st of entry.states) {
          if (!st?.el || st.el.isConnected === false) continue;
          if (st.el.tagName === 'BUTTON') {
            if ((st.el.getAttribute('aria-pressed') === 'true') !== Boolean(st.checked))
              st.el.click();
            continue;
          }
          // React hears a checkbox only through its click; a radio cannot be clicked off.
          if (st.el.type === 'checkbox') {
            if (st.el.checked !== Boolean(st.checked)) st.el.click();
            if (st.el.checked === Boolean(st.checked)) continue;
          }
          setNative(st.el, 'checked', Boolean(st.checked));
          st.el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        restored += 1;
      }
    } catch {
      // Ignore detached or protected nodes while restoring remaining fields.
    }
  }
  return { restored, left };
}
