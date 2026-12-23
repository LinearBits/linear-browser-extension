import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const kitPolicySource = readFileSync(
  new URL('../companion-kit-policy.js', import.meta.url),
  'utf8',
);
const kitRatingSource = readFileSync(
  new URL('../companion-kit-rating.js', import.meta.url),
  'utf8',
);
const kitOutreachSource = readFileSync(
  new URL('../companion-kit-outreach.js', import.meta.url),
  'utf8',
);
const kitSource = readFileSync(new URL('../companion-kit.js', import.meta.url), 'utf8');
const popupElementsSource = readFileSync(new URL('../popup-elements.js', import.meta.url), 'utf8');
const popupFormatSource = readFileSync(new URL('../popup-format.js', import.meta.url), 'utf8');
const kitMatchSource = readFileSync(new URL('../companion-kit-match.js', import.meta.url), 'utf8');
const popupMatchSource = readFileSync(new URL('../popup-match.js', import.meta.url), 'utf8');
const popupInsightsCatalogSource = readFileSync(
  new URL('../popup-insights-catalog.js', import.meta.url),
  'utf8',
);
const popupInsightsSource = readFileSync(new URL('../popup-insights.js', import.meta.url), 'utf8');
const popupApplyRunnerSource = readFileSync(
  new URL('../popup-apply-runner.js', import.meta.url),
  'utf8',
);
const popupApplySource = readFileSync(new URL('../popup-apply.js', import.meta.url), 'utf8');
const popupTrackNotesSource = readFileSync(
  new URL('../popup-track-notes.js', import.meta.url),
  'utf8',
);
const popupTrackTodaySource = readFileSync(
  new URL('../popup-track-today.js', import.meta.url),
  'utf8',
);
const popupTrackPaletteSource = readFileSync(
  new URL('../popup-track-palette.js', import.meta.url),
  'utf8',
);
const popupTrackSource = readFileSync(new URL('../popup-track.js', import.meta.url), 'utf8');
const popupCaptureSource = readFileSync(new URL('../popup-capture.js', import.meta.url), 'utf8');
const popupRuntimeSource = readFileSync(new URL('../popup-runtime.js', import.meta.url), 'utf8');
const popupScanSource = readFileSync(new URL('../popup-scan.js', import.meta.url), 'utf8');
const popupChromeSource = readFileSync(new URL('../popup-chrome.js', import.meta.url), 'utf8');
const popupSettingsActionsSource = readFileSync(
  new URL('../popup-settings-actions.js', import.meta.url),
  'utf8',
);
const popupHelpersSource = readFileSync(new URL('../popup-helpers.js', import.meta.url), 'utf8');
const popupActionsSource = readFileSync(new URL('../popup-actions.js', import.meta.url), 'utf8');

export const popupScriptUrl = new URL('../popup.js', import.meta.url);

export function popupRuntime(source, overrides = {}, pageUrl) {
  const nodes = new Map();
  const documentListeners = new Map();
  const storageValues = {};
  let document;

  function createElement(tagName = 'div', id = '') {
    const listeners = new Map();
    const element = {
      id,
      tagName: tagName.toUpperCase(),
      type: '',
      textContent: '',
      className: '',
      value: '',
      placeholder: '',
      disabled: false,
      hidden: false,
      open: false,
      isContentEditable: false,
      childElementCount: 0,
      children: [],
      attributes: {},
      dataset: {},
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(type, listener) {
        listeners.set(type, [...(listeners.get(type) || []), listener]);
      },
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      },
      getAttribute(name) {
        return this.attributes[name] ?? null;
      },
      append(...children) {
        this.children.push(...children);
        this.childElementCount = this.children.filter((child) => child?.nodeType !== 3).length;
      },
      replaceChildren(...children) {
        this.children = children;
        this.childElementCount = children.filter((child) => child?.nodeType !== 3).length;
      },
      focus() {
        document.activeElement = this;
      },
      select() {},
      remove() {},
      closest() {
        return null;
      },
      dispatch(type, event = {}) {
        for (const listener of listeners.get(type) || []) listener({ target: this, ...event });
      },
      click() {
        this.clickCount = (this.clickCount || 0) + 1;
        for (const listener of listeners.get('click') || []) listener({ target: this });
      },
    };
    return element;
  }

  document = {
    activeElement: null,
    documentElement: null,
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, createElement('div', id));
      return nodes.get(id);
    },
    createElement,
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
    addEventListener(type, listener) {
      documentListeners.set(type, listener);
    },
    execCommand() {
      return true;
    },
  };
  document.documentElement = createElement('html', 'html');
  document.documentElement.removeAttribute = function (name) {
    delete this.attributes[name];
  };
  document.body = createElement('body', 'body');
  document.activeElement = document.body;

  const chrome = {
    runtime: {
      lastError: null,
      async sendMessage(message) {
        if (message.action === 'getSettings') {
          return {
            ok: true,
            settings: {
              apiBase: 'https://linearbits.com',
              appBase: 'https://linearbits.com/jobs',
              connected: true,
            },
          };
        }
        if (message.action === 'inspect')
          return { ok: true, job: null, status: { status: 'untracked' } };
        return { ok: true };
      },
    },
    permissions: {
      async contains() {
        return true;
      },
      async request() {
        return true;
      },
    },
    storage: {
      local: {
        async get(key) {
          return { [key]: storageValues[key] };
        },
        async set(value) {
          Object.assign(storageValues, value);
        },
        async remove(key) {
          delete storageValues[key];
        },
      },
    },
    tabs: {
      async create() {},
    },
  };

  Object.assign(chrome, overrides);

  const context = vm.createContext({
    chrome,
    console,
    Date,
    document,
    Intl,
    location: pageUrl ? { href: pageUrl } : undefined,
    navigator: { clipboard: { async writeText() {} } },
    URL,
  });
  context.globalThis = context;
  new vm.Script(kitPolicySource, { filename: 'companion-kit-policy.js' }).runInContext(context);
  new vm.Script(kitRatingSource, { filename: 'companion-kit-rating.js' }).runInContext(context);
  new vm.Script(kitOutreachSource, { filename: 'companion-kit-outreach.js' }).runInContext(context);
  new vm.Script(kitMatchSource, { filename: 'companion-kit-match.js' }).runInContext(context);
  new vm.Script(kitSource, { filename: 'companion-kit.js' }).runInContext(context);
  new vm.Script(popupElementsSource, { filename: 'popup-elements.js' }).runInContext(context);
  new vm.Script(popupFormatSource, { filename: 'popup-format.js' }).runInContext(context);
  new vm.Script(popupInsightsCatalogSource, { filename: 'popup-insights-catalog.js' }).runInContext(
    context,
  );
  new vm.Script(popupMatchSource, { filename: 'popup-match.js' }).runInContext(context);
  new vm.Script(popupInsightsSource, { filename: 'popup-insights.js' }).runInContext(context);
  new vm.Script(popupApplyRunnerSource, { filename: 'popup-apply-runner.js' }).runInContext(
    context,
  );
  new vm.Script(popupApplySource, { filename: 'popup-apply.js' }).runInContext(context);
  new vm.Script(popupTrackNotesSource, { filename: 'popup-track-notes.js' }).runInContext(context);
  new vm.Script(popupTrackTodaySource, { filename: 'popup-track-today.js' }).runInContext(context);
  new vm.Script(popupTrackPaletteSource, { filename: 'popup-track-palette.js' }).runInContext(
    context,
  );
  new vm.Script(popupTrackSource, { filename: 'popup-track.js' }).runInContext(context);
  new vm.Script(popupCaptureSource, { filename: 'popup-capture.js' }).runInContext(context);
  new vm.Script(popupRuntimeSource, { filename: 'popup-runtime.js' }).runInContext(context);
  new vm.Script(popupChromeSource, { filename: 'popup-chrome.js' }).runInContext(context);
  new vm.Script(popupScanSource, { filename: 'popup-scan.js' }).runInContext(context);
  new vm.Script(popupSettingsActionsSource, { filename: 'popup-settings-actions.js' }).runInContext(
    context,
  );
  new vm.Script(popupHelpersSource, { filename: 'popup-helpers.js' }).runInContext(context);
  new vm.Script(popupActionsSource, { filename: 'popup-actions.js' }).runInContext(context);
  new vm.Script(source, { filename: 'popup.js' }).runInContext(context);
  return { context, nodes, storageValues, chrome };
}
