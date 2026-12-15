import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../watcher.js', import.meta.url), 'utf8');

function createHarness(initialUrl = 'https://jobs.example.com/apply', initialBody = '') {
  const documentListeners = new Map();
  const globalListeners = new Map();
  const navListeners = new Map();
  const messages = [];
  const timers = new Map();
  const dueAt = new Map();
  const observers = [];
  const semanticRegions = [];
  const runtimeListeners = [];
  let body = initialBody;
  let href = initialUrl;
  let now = 10_000;
  let timerId = 0;
  let innerTextReads = 0;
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
    textContent: { get: () => body },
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
    querySelectorAll() {
      return semanticRegions;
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

test('application-control fallback reports once and removes page and form credentials', () => {
  const harness = createHarness(
    'https://jobs.example.com/apply?job=42&utm_source=mail&email=sam%40example.com&access_token=secret#resume',
  );
  harness.run();
  const form = harness.makeForm({
    action: 'https://user:secret@jobs.example.com/apply?candidate=private#step',
  });
  const control = harness.makeControl(form);

  harness.click(control);
  harness.emit('submit', { target: form });

  const submissions = harness.messages.filter((message) => message.action === 'watcher:submission');
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].evidence, 'application-control-click');
  assert.equal(submissions[0].url, 'https://jobs.example.com/apply?job=42');
  assert.equal(submissions[0].formAction, 'https://jobs.example.com/apply');
});

test('ignores contact forms, invalid forms, and hidden submit controls', () => {
  const harness = createHarness();
  harness.run();
  const contact = harness.makeForm({ action: 'https://jobs.example.com/contact', text: 'Loan application support' });
  harness.click(harness.makeControl(contact, 'Submit'));

  const invalid = harness.makeForm({ valid: false });
  harness.click(harness.makeControl(invalid));

  const hidden = harness.makeForm();
  harness.click(harness.makeControl(hidden, 'Submit application', { style: { display: 'none' } }));
  assert.equal(harness.messages.filter((message) => message.action === 'watcher:submission').length, 0);
});

test('recognizes a dynamic ATS review step without repeating earlier identity fields', () => {
  const harness = createHarness('https://acme.wd1.myworkdayjobs.com/careers/job/engineer');
  harness.run();
  const form = harness.makeForm({
    text: 'Review and submit',
    action: 'https://acme.wd1.myworkdayjobs.com/careers/job/engineer',
    controls: [{ type: 'submit', name: 'submit', value: 'Submit', getAttribute: () => null }],
  });
  harness.click(harness.makeControl(form, 'Submit'));
  assert.equal(harness.messages.filter((message) => message.action === 'watcher:submission').length, 1);
});

test('does not treat submitted=false as success but recognizes a confirmation route', () => {
  const harness = createHarness('https://jobs.example.com/apply?submitted=false', 'Job application');
  harness.run();
  harness.flushTimers();
  assert.equal(harness.messages.find((message) => message.action === 'watcher:ready').successCandidate, false);

  harness.history.pushState({}, '', '/application/submitted');
  harness.flushTimers();
  const page = harness.messages.filter((message) => message.action === 'watcher:page').at(-1);
  assert.equal(page.url, 'https://jobs.example.com/application/submitted');
  assert.equal(page.successCandidate, true);
});

test('requires same-frame submission or a visible semantic region for success text', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application. Application has been submitted');
  harness.run();
  assert.equal(harness.messages.find((message) => message.action === 'watcher:ready').successCandidate, false);

  const form = harness.makeForm();
  harness.click(harness.makeControl(form));
  harness.setSuccessRegion('Application has been submitted');
  harness.mutate();
  harness.flushTimers();
  const success = harness.messages.filter(
    (message) => message.action === 'watcher:page' && message.successCandidate,
  );
  assert.equal(success.length, 1);
});

test('detects a new body success phrase only after the local form was submitted', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application');
  harness.run();
  harness.click(harness.makeControl(harness.makeForm()));
  harness.setBody('Thank you for applying');
  harness.mutate();
  harness.flushTimers();
  assert.equal(
    harness.messages.filter((message) => message.action === 'watcher:page' && message.successCandidate).length,
    1,
  );
});

test('reports two applications completed on the same SPA route', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application');
  harness.run();
  const form = harness.makeForm();
  const control = harness.makeControl(form);

  harness.click(control);
  harness.setSuccessRegion('Application submitted');
  harness.mutate();
  harness.flushTimers();

  harness.setSuccessRegion('');
  harness.setBody('Next job application');
  harness.mutate();
  harness.flushTimers();

  harness.advance(2_000);
  harness.click(control);
  harness.setSuccessRegion('Application submitted');
  harness.mutate();
  harness.flushTimers();

  assert.equal(harness.messages.filter((message) => message.action === 'watcher:submission').length, 2);
  assert.equal(
    harness.messages.filter((message) => message.action === 'watcher:page' && message.successCandidate).length,
    2,
  );
});

test('installing the watcher twice does not duplicate listeners or observers', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application');
  harness.run();
  harness.run();
  assert.equal(harness.documentListeners.get('click').length, 1);
  assert.equal(harness.documentListeners.get('submit').length, 1);
  assert.equal(harness.globalListeners.get('popstate').length, 1);
  assert.equal(harness.observers.length, 1);
  assert.equal(harness.messages.filter((message) => message.action === 'watcher:ready').length, 1);
});

test('does not report lifecycle messages from an unrelated page on an approved origin', () => {
  const harness = createHarness('https://jobs.example.com/account/profile?user=42');
  harness.run();
  harness.mutate();
  harness.flushTimers();
  assert.equal(harness.messages.length, 0);
});

test('does not report or accept a non-job application on a generic apply route', () => {
  const harness = createHarness('https://finance.example.com/apply', 'Loan application');
  harness.run();
  const form = harness.makeForm({
    action: 'https://finance.example.com/apply',
    text: 'Application for a home loan',
    controls: [
      { type: 'email', name: 'email', getAttribute: () => null },
      { type: 'text', name: 'full_name', getAttribute: () => null },
    ],
  });
  harness.click(harness.makeControl(form));
  harness.emit('submit', { target: form });
  harness.mutate();
  harness.flushTimers();
  assert.equal(harness.messages.length, 0);
});

test('teardown immediately removes listeners and stops the current document', () => {
  const harness = createHarness();
  harness.run();
  const messagesBeforeDisable = harness.messages.length;
  assert.equal(harness.teardown(), true);
  assert.equal(harness.documentListeners.get('click').length, 0);
  assert.equal(harness.documentListeners.get('submit').length, 0);
  assert.equal(harness.globalListeners.get('popstate').length, 0);
  assert.ok(harness.observers.every((observer) => observer.disconnected));
  harness.click(harness.makeControl(harness.makeForm()));
  harness.mutate();
  harness.flushTimers();
  assert.equal(harness.messages.length, messagesBeforeDisable);
});

test('a page that mutates faster than the debounce still gets its confirmation scanned', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application');
  harness.run();
  harness.flushTimers();
  harness.setSuccessRegion('Application has been submitted');
  for (let tick = 0; tick < 10; tick += 1) {
    harness.mutate();
    harness.advance(200);
    harness.runDueTimers();
  }
  assert.equal(
    harness.messages.filter((message) => message.action === 'watcher:page' && message.successCandidate).length,
    1,
  );
});

test('F087: uses Navigation API without patching history, observes document.body, avoids innerText reflows, and filters before getComputedStyle', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application');
  harness.run();
  assert.equal(harness.history.pushState, harness.originalPushState, 'does not monkey-patch isolated-world history.pushState');
  assert.equal(harness.navListeners.get('currententrychange')?.length, 1);
  assert.equal(harness.globalListeners.get('hashchange')?.length, 1);
  assert.equal(harness.observers[0].target, harness.document.body, 'observes document.body, not documentElement');
  assert.equal(harness.getInnerTextReads(), 0, 'uses textContent rather than innerText');

  // Non-matching clicks and non-matching semantic regions skip getComputedStyle ancestor walks.
  harness.resetComputedStyleCalls();
  harness.setSuccessRegion('Careers navigation menu');
  harness.mutate();
  harness.flushTimers();
  assert.equal(harness.getComputedStyleCalls(), 0, 'non-matching semantic regions do not call getComputedStyle');

  harness.click(harness.makeControl(harness.makeForm(), 'Read more'));
  assert.equal(harness.getComputedStyleCalls(), 0, 'non-matching button clicks do not call getComputedStyle');

  assert.equal(harness.teardown(), true);
  assert.equal(harness.navListeners.get('currententrychange')?.length, 0);
  assert.equal(harness.globalListeners.get('hashchange')?.length, 0);
});
