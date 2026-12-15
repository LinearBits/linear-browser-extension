import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const kitSource = readFileSync(new URL('../companion-kit.js', import.meta.url), 'utf8');
const popupFormatSource = readFileSync(new URL('../popup-format.js', import.meta.url), 'utf8');
const popupInsightsSource = readFileSync(new URL('../popup-insights.js', import.meta.url), 'utf8');
const popupApplySource = readFileSync(new URL('../popup-apply.js', import.meta.url), 'utf8');
const popupTrackSource = readFileSync(new URL('../popup-track.js', import.meta.url), 'utf8');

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
      classList: { add() { }, remove() { }, toggle() { } },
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
      select() { },
      remove() { },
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
      async create() { },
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
    navigator: { clipboard: { async writeText() { } } },
    URL,
  });
  context.globalThis = context;
  new vm.Script(kitSource, { filename: 'companion-kit.js' }).runInContext(context);
  new vm.Script(popupFormatSource, { filename: 'popup-format.js' }).runInContext(context);
  new vm.Script(popupInsightsSource, { filename: 'popup-insights.js' }).runInContext(context);
  new vm.Script(popupApplySource, { filename: 'popup-apply.js' }).runInContext(context);
  new vm.Script(popupTrackSource, { filename: 'popup-track.js' }).runInContext(context);
  new vm.Script(source, { filename: 'popup.js' }).runInContext(context);
  return { context, nodes, storageValues, chrome };
}
