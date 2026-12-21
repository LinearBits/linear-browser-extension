import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './watcherHarness.mjs';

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

test('a page that keeps mutating is not read again while there is nothing to report', () => {
  const harness = createHarness('https://jobs.example.com/apply', 'Job application');
  harness.run();
  harness.flushTimers();
  const before = {
    text: harness.getBodyTextReads(),
    forms: harness.getFormQueries(),
    messages: harness.messages.length,
  };
  for (let tick = 0; tick < 20; tick += 1) {
    harness.mutate();
    harness.flushTimers();
  }
  assert.equal(harness.getBodyTextReads(), before.text, 'the page text is not read again');
  assert.equal(harness.getFormQueries(), before.forms, 'the forms are not searched again');
  assert.equal(harness.messages.length, before.messages, 'and nothing is sent');

  // A new address is still checked and reported.
  harness.history.pushState({}, '', '/apply/step-2');
  harness.flushTimers();
  assert.equal(harness.messages.at(-1).action, 'watcher:page');
  assert.equal(harness.messages.at(-1).url, 'https://jobs.example.com/apply/step-2');

  // A confirmation that appears later still gets through, once.
  harness.setSuccessRegion('Application has been submitted');
  harness.mutate();
  harness.flushTimers();
  harness.mutate();
  harness.flushTimers();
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
