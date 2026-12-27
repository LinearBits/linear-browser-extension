import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './watcherHarness.mjs';

const WORKDAY_APPLY =
  'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Platform-Engineer_R-10421/apply/applyManually';
const submissions = (harness) =>
  harness.messages.filter((message) => message.action === 'watcher:submission');
const successes = (harness) =>
  harness.messages.filter(
    (message) => ['watcher:page', 'watcher:ready'].includes(message.action) && message.successCandidate,
  );

test('a Workday Submit outside any <form> is tracked inside the apply flow', () => {
  const harness = createHarness(WORKDAY_APPLY);
  harness.run();
  const scope = harness.makeScope({
    text: 'Review. My Information. First Name Sam. Email Address sam@example.com. Resume sam.pdf',
    controls: [{ type: 'button', textContent: 'Back' }, { type: 'button', textContent: 'Submit' }],
  });
  harness.click(harness.makeScopedControl(scope, 'Submit'));

  const [submission] = submissions(harness);
  assert.equal(submissions(harness).length, 1);
  assert.equal(submission.evidence, 'application-control-click');
  assert.equal(submission.formAction, WORKDAY_APPLY);

  harness.setSuccessRegion('Congratulations! Your application has been submitted.');
  harness.mutate();
  harness.flushTimers();
  assert.equal(successes(harness).length, 1);
});

test('a Submit outside a form and outside any known application scope is ignored', () => {
  const harness = createHarness(WORKDAY_APPLY);
  harness.run();
  harness.click(harness.makeScopedControl(null, 'Submit'));
  const generic = createHarness('https://news.example.com/subscribe');
  generic.run();
  const newsletter = generic.makeScope({
    text: 'Join our talent community newsletter',
    matches: 'role="form"',
    controls: [{ type: 'button', textContent: 'Submit' }],
  });
  generic.click(generic.makeScopedControl(newsletter, 'Submit'));
  assert.equal(submissions(harness).length, 0);
  assert.equal(submissions(generic).length, 0);
});

test('LinkedIn Easy Apply: the modal submit and its "application was sent" dialog are tracked', () => {
  const harness = createHarness('https://www.linkedin.com/jobs/view/4012345678/', 'Senior Engineer at Acme');
  harness.run();
  const modal = harness.makeScope({
    text: 'Apply to Acme. Contact info. Email address sam@example.com. Mobile phone number. Resume sam.pdf',
    matches: 'jobs-easy-apply-modal',
    controls: [
      { type: 'email', name: 'email' },
      { type: 'tel', name: 'phone' },
    ],
  });
  harness.click(harness.makeScopedControl(modal, 'Submit application'));
  assert.equal(submissions(harness).length, 1);

  harness.setSuccessRegion('Application sent. Your application was sent to Acme!');
  harness.mutate();
  harness.flushTimers();
  assert.equal(successes(harness).length, 1);
});

test('LinkedIn "Application sent" confirms a form submission', () => {
  const harness = createHarness('https://www.linkedin.com/jobs/view/4012345678/', 'Senior Engineer at Acme');
  harness.run();
  harness.click(harness.makeControl(harness.makeForm()));
  harness.setSuccessRegion('Application sent');
  harness.mutate();
  harness.flushTimers();
  assert.equal(successes(harness).length, 1);
});

test('a full-page redirect to a generic thank-you page is reported for the pending check', () => {
  const redirect = createHarness('https://careers.acme.example/thank-you', 'Thanks for your interest in Acme.');
  redirect.run();
  const [ready] = redirect.messages;
  assert.equal(ready?.action, 'watcher:ready');
  assert.equal(ready.successCandidate, true);
  assert.equal(ready.url, 'https://careers.acme.example/thank-you');

  const spa = createHarness('https://careers.acme.example/account/profile');
  spa.run();
  spa.flushTimers();
  assert.equal(spa.messages.length, 0);
  spa.history.pushState({}, '', '/confirmation');
  spa.flushTimers();
  assert.equal(successes(spa).length, 1);
});

test('the Lever confirmation page is recognized by its address', () => {
  const harness = createHarness('https://jobs.lever.co/acme/1f2e/thanks', 'See you soon');
  harness.run();
  harness.flushTimers();
  assert.equal(successes(harness).length, 1);
});

test('a field inside a web component reports the application as started', () => {
  const harness = createHarness('https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/job/1');
  harness.run();
  const form = harness.makeForm({ text: 'Apply for this job. Resume. Email.' });
  const inner = {
    type: 'text',
    matches: () => true,
    closest: () => null,
    getRootNode: () => ({ host: { closest: () => form } }),
  };
  harness.emit('input', { type: 'input', target: {}, composedPath: () => [inner] });
  harness.flushTimers();
  assert.equal(harness.messages.filter(({ action }) => action === 'watcher:inProgress').length, 1);
});
