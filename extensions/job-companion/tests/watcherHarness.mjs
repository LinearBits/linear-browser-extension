import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../watcher.js', import.meta.url), 'utf8');

export function createHarness(initialUrl = 'https://jobs.example.com/apply', initialBody = '') {
  const documentListeners = new Map();
  const globalListeners = new Map();
  const navListeners = new Map();
  const messages = [];
  const timers = new Map();
  const dueAt = new Map();
  const observers = [];
  const semanticRegions = [];
  const flowScopes = [];
  const runtimeListeners = [];
  let body = initialBody;
  let href = initialUrl;
  let now = 10_000;
  let timerId = 0;
  let innerTextReads = 0;
  let bodyTextReads = 0;
  let formQueries = 0;
  let computedStyleCalls = 0;

  class HTMLFormElementStub {}
  class FakeDate extends Date {
    static now() {
      return now;
    }
  }
  class MutationObserverStub {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }

    observe(target, options) {
      this.target = target;
      this.options = options;
    }

    disconnect() {
      this.disconnected = true;
    }
  }

  const location = {};
  Object.defineProperties(location, {
    href: {
      get: () => href,
      set: (value) => {
        href = new URL(value, href).toString();
      },
    },
    hostname: { get: () => new URL(href).hostname },
  });

  const bodyElement = {};
  Object.defineProperties(bodyElement, {
    textContent: {
      get: () => {
        bodyTextReads += 1;
        return body;
      },
    },
    innerText: {
      get: () => {
        innerTextReads += 1;
        return body;
      },
    },
  });
  const document = {
    body: bodyElement,
    documentElement: {},
    addEventListener(type, listener) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      documentListeners.set(
        type,
        (documentListeners.get(type) || []).filter((candidate) => candidate !== listener),
      );
    },
    querySelectorAll(selector) {
      if (selector === 'form') formQueries += 1;
      return flowScopes.length && selector.includes('applyFlowPage') ? flowScopes : semanticRegions;
    },
  };
  const emitNav = (type) => {
    for (const listener of [...(navListeners.get(type) || [])]) listener({});
  };
  const navigation = {
    addEventListener(type, listener) {
      if (!navListeners.has(type)) navListeners.set(type, []);
      navListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      navListeners.set(
        type,
        (navListeners.get(type) || []).filter((candidate) => candidate !== listener),
      );
    },
  };
  const history = {
    pushState(_state, _title, nextUrl) {
      if (nextUrl != null) {
        location.href = nextUrl;
        emitNav('currententrychange');
      }
    },
    replaceState(_state, _title, nextUrl) {
      if (nextUrl != null) {
        location.href = nextUrl;
        emitNav('currententrychange');
      }
    },
  };
  const originalPushState = history.pushState;
  const context = {
    browser: {
      runtime: {
        sendMessage: (message) => messages.push(message),
        onMessage: {
          addListener(listener) {
            runtimeListeners.push(listener);
          },
          removeListener(listener) {
            const index = runtimeListeners.indexOf(listener);
            if (index >= 0) runtimeListeners.splice(index, 1);
          },
        },
      },
    },
    clearTimeout(id) {
      timers.delete(id);
      dueAt.delete(id);
    },
    setTimeout(callback, delay = 0) {
      const id = ++timerId;
      timers.set(id, callback);
      dueAt.set(id, now + delay);
      return id;
    },
    document,
    history,
    navigation,
    location,
    addEventListener(type, listener) {
      if (!globalListeners.has(type)) globalListeners.set(type, []);
      globalListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      globalListeners.set(
        type,
        (globalListeners.get(type) || []).filter((candidate) => candidate !== listener),
      );
    },
    getComputedStyle(element) {
      computedStyleCalls += 1;
      return {
        display: element.style?.display || 'block',
        visibility: element.style?.visibility || 'visible',
        opacity: element.style?.opacity || '1',
        contentVisibility: element.style?.contentVisibility || 'visible',
      };
    },
    HTMLFormElement: HTMLFormElementStub,
    MutationObserver: MutationObserverStub,
    URL,
    Date: FakeDate,
  };
  context.globalThis = context;

  const run = () => vm.runInNewContext(source, context);
  const emit = (type, event) => {
    for (const listener of [...(documentListeners.get(type) || [])]) listener(event);
  };
  const flushTimers = () => {
    for (let round = 0; round < 20 && timers.size; round += 1) {
      const pending = [...timers.values()];
      timers.clear();
      for (const callback of pending) callback();
    }
  };
  const makeForm = ({
    action = 'https://jobs.example.com/apply',
    text = 'Job application',
    controls = [{ type: 'email', name: 'email', id: 'email', autocomplete: 'email' }],
    valid = true,
    style = {},
  } = {}) => {
    const formControls = controls.map((field) => ({
      getAttribute: () => null,
      ...field,
    }));
    const form = new HTMLFormElementStub();
    Object.assign(form, {
      action,
      textContent: text,
      style,
      hidden: false,
      isConnected: true,
      parentElement: null,
      getAttribute(name) {
        return name === 'aria-label' ? text : null;
      },
      hasAttribute: () => false,
      querySelectorAll: () => formControls,
      querySelector: (selector) =>
        selector === 'input[type="file"]' ? formControls.find((field) => field.type === 'file') || null : null,
      checkValidity: () => valid,
    });
    return form;
  };
  // A Workday or LinkedIn Easy Apply container: no <form>, matched by selector.
  const makeScope = ({ text = 'Job application', controls = [], matches = 'applyFlowPage', style = {} } = {}) => {
    const scopeControls = controls.map((field) => ({ getAttribute: () => null, ...field }));
    const scope = {
      textContent: text,
      style,
      hidden: false,
      isConnected: true,
      parentElement: null,
      getAttribute: () => null,
      hasAttribute: () => false,
      matches: (selector) => selector.includes(matches),
      querySelectorAll: () => scopeControls,
      querySelector: (selector) =>
        selector === 'input[type="file"]'
          ? scopeControls.find((field) => field.type === 'file') || null
          : null,
    };
    flowScopes.push(scope);
    return scope;
  };
  const makeScopedControl = (scope, label = 'Submit') => ({
    textContent: label,
    value: '',
    disabled: false,
    hidden: false,
    isConnected: true,
    parentElement: scope,
    style: {},
    getAttribute: (name) => (name === 'aria-label' ? label : null),
    hasAttribute: () => false,
    closest: (selector) => (selector === 'form' || !scope ? null : scope),
  });
  const makeControl = (form, label = 'Submit application', overrides = {}) => ({
    form,
    textContent: label,
    value: '',
    disabled: false,
    hidden: false,
    isConnected: true,
    parentElement: form,
    style: {},
    getAttribute(name) {
      if (name === 'aria-label') return label;
      if (name === 'aria-disabled') return null;
      return null;
    },
    hasAttribute: () => false,
    closest: () => form,
    ...overrides,
  });
  const click = (control) => emit('click', { target: { closest: () => control } });
  const setBody = (value) => {
    body = value;
  };
  const setSuccessRegion = (value) => {
    semanticRegions.length = 0;
    if (!value) return;
    semanticRegions.push({
      innerText: value,
      textContent: value,
      hidden: false,
      isConnected: true,
      parentElement: null,
      style: {},
      getAttribute: () => null,
      hasAttribute: () => false,
    });
  };
  const mutate = () => {
    for (const observer of observers) if (!observer.disconnected) observer.callback();
  };

  return {
    run,
    emit,
    click,
    flushTimers,
    makeForm,
    makeControl,
    makeScope,
    makeScopedControl,
    setBody,
    setSuccessRegion,
    mutate,
    messages,
    history,
    originalPushState,
    location,
    document,
    documentListeners,
    globalListeners,
    navListeners,
    observers,
    getInnerTextReads: () => innerTextReads,
    getBodyTextReads: () => bodyTextReads,
    getFormQueries: () => formQueries,
    getComputedStyleCalls: () => computedStyleCalls,
    resetComputedStyleCalls: () => {
      computedStyleCalls = 0;
    },
    teardown: () => context.__linearJobWatcherController?.teardown?.(),
    runtimeListeners,
    advance: (milliseconds) => {
      now += milliseconds;
    },
    runDueTimers: () => {
      for (const [id, callback] of [...timers]) {
        if (dueAt.get(id) > now) continue;
        timers.delete(id);
        dueAt.delete(id);
        callback();
      }
    },
  };
}
