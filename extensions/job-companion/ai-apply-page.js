// AI Apply page routine. The runner (ai-apply.js) injects aiApplyPageAction
// alongside its declared pageDeps via chrome.scripting.executeScript.
// Every command re-reads the DOM; nothing persists between calls except the
// data attributes it stamps on the scope and on question fields.
//
// Hard rules enforced here as well as in the orchestrator:
//   - CAPTCHA widgets are detected and reported, never clicked or typed into.
//   - A password is typed only into password inputs inside the same sign-in /
//     sign-up form as the username field, on an https origin the caller allows.
//   - Consent boxes are ticked only when the caller passes acceptConsents: true.
//   - EEO / demographic fields are filled only from the vault values passed in.

import { bootstrapPageDeps } from './page-deps.js';
import { registerAtsRegistry } from './ats-registry.js';
import { registerDomPrimitives } from './dom-primitives.js';
import { registerFieldWidgets } from './field-widgets.js';
import { registerFieldEngine } from './field-engine.js';
import { registerAiApplyPageDetect } from './ai-apply-page-detect.js';
import { registerAiApplyPageFields } from './ai-apply-page-fields.js';
import { registerAiApplyPageActions } from './ai-apply-page-actions.js';

export async function aiApplyPageAction(command, input) {
  const ns = globalThis.__ljPage || {};
  const options = input && typeof input === 'object' ? input : {};
  const idleMs = Number(options.settleIdleMs) > 0 ? Number(options.settleIdleMs) : 800;
  const maxMs = Number(options.settleMaxMs) > 0 ? Number(options.settleMaxMs) : 15000;
  const SCOPE_ATTR = 'data-linear-job-ai-apply-scope';
  const KEY_ATTR = 'data-lj-ai-key';

  const safeUrl = () => {
    try {
      const url = new URL(location.href);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '';
    }
  };

  let cachedBodyText = null;
  const getBodyText = () => {
    if (cachedBodyText === null) {
      cachedBodyText = String(document.body?.innerText ?? document.body?.textContent ?? '').slice(
        0,
        30000,
      );
    }
    return cachedBodyText;
  };

  const engine = ns.createFieldEngine({
    idleMs,
    maxMs,
    scopeAttr: SCOPE_ATTR,
    knownAts: ns.isKnownAtsHost(location.hostname),
    onReset: () => {
      cachedBodyText = null;
    },
  });

  const detectors = ns.createAiApplyDetectors({ engine, options, SCOPE_ATTR, getBodyText });
  const fields = ns.createAiApplyFields({
    engine,
    detectors,
    options,
    idleMs,
    maxMs,
    KEY_ATTR,
    safeUrl,
  });
  const actions = ns.createAiApplyActions({
    engine,
    detectors,
    fields,
    options,
    SCOPE_ATTR,
    safeUrl,
    getBodyText,
    isKnownAtsHost: ns.isKnownAtsHost,
  });

  if (command !== 'inspect' && command !== 'wait') {
    let origin = '';
    try {
      const current = new URL(location.href);
      if (current.protocol === 'https:') origin = current.origin;
    } catch {
      // A page without an HTTPS origin cannot receive application data.
    }
    if (
      !origin ||
      options.expectedUrl !== location.href ||
      !Array.isArray(options.allowedOrigins) ||
      !options.allowedOrigins.includes(origin)
    ) {
      return command === 'account' ? { ok: false, reason: 'origin' } : { reason: 'origin' };
    }
  }

  switch (command) {
    case 'inspect':
      return actions.runInspectCommand();
    case 'clickApply':
      return actions.runClickApplyCommand();
    case 'switchAuth':
      return actions.runSwitchAuthCommand();
    case 'account':
      return actions.runAccountCommand();
    case 'code':
      return actions.runCodeCommand();
    case 'scope':
      return actions.runScopeCommand();
    case 'attach':
      return actions.runAttachCommand();
    case 'complete':
      return fields.runCompleteCommand();
    case 'answer':
      return fields.runAnswerCommand();
    case 'advance':
      return actions.runAdvanceCommand();
    case 'errors':
      return fields.collectErrors(
        detectors.markedScope() || engine.findScope()?.el || document.body,
      );
    case 'snapshot':
      return fields.runSnapshotCommand();
    case 'wait':
      await engine.sleep(Math.max(0, Math.min(Number(options.ms) || 0, 10000)));
      return { ok: true };
    default:
      return { error: 'unknown-command' };
  }
}

aiApplyPageAction.pageDeps = [
  registerAtsRegistry,
  registerDomPrimitives,
  registerFieldWidgets,
  registerFieldEngine,
  registerAiApplyPageDetect,
  registerAiApplyPageFields,
  registerAiApplyPageActions,
];

bootstrapPageDeps(aiApplyPageAction.pageDeps);
