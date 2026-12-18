import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { popupRuntime, popupScriptUrl } from './popupHarness.mjs';
import { createBackgroundFeatures } from '../background-features.js';

const popupHtmlUrl = new URL('../popup.html', import.meta.url);

test('popup keeps keyboard, status, reduced-motion, and form-control affordances', async () => {
  const html = await readFile(popupHtmlUrl, 'utf8');
  assert.match(html, /<main id="popupMain" aria-busy="false">/);
  assert.match(html, /id="jobStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="deadlineAlert"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\)/);
  for (const id of [
    'apiBase',
    'appBase',
    'connectionToken',
    'editTitle',
    'editCompany',
    'editLocation',
  ]) {
    assert.match(html, new RegExp(`<label for="${id}">`));
  }
  for (const [id, shortcut] of [
    ['save', 'S'],
    ['applied', 'A'],
    ['fill', 'F'],
    ['editJob', 'E'],
    ['copySummary', 'C'],
    ['rescan', 'R'],
    ['helpToggle', '\\?'],
  ]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*aria-keyshortcuts="${shortcut}"`));
  }
  for (const id of ['jobEditor', 'insightsPanel', 'recentPanel', 'shortcutHelp']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /id="helpToggle"[^>]*aria-controls="shortcutHelp"/);
  assert.match(html, /Shortcuts are paused while you type in a field\./);
  const buttons = html.match(/<button\b[^>]*>/g) || [];
  assert.ok(buttons.length >= 15);
  assert.ok(buttons.every((button) => /\btype="button"/.test(button)));
  assert.doesNotMatch(
    html,
    /<script(?![^>]*src="(?:theme-init|companion-kit(?:-[a-z-]+)?|popup(?:-[a-z-]+)?)\.js")/,
  );
});

test('header shortcut help closes from its summary and restores focus', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  const help = nodes.get('shortcutHelp');
  const summary = nodes.get('shortcutHelpSummary');
  const trigger = nodes.get('helpToggle');
  trigger.click();
  assert.equal(help.hidden, false);
  assert.equal(vm.runInContext('document.activeElement.id', context), summary.id);
  help.open = false;
  help.dispatch('toggle');
  assert.equal(help.hidden, true);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(vm.runInContext('document.activeElement.id', context), trigger.id);
});

test('settings navigation opens a collapsed section and focuses its disclosure', async () => {
  const [html, source] = await Promise.all([
    readFile(popupHtmlUrl, 'utf8'),
    readFile(popupScriptUrl, 'utf8'),
  ]);
  const settingsNavigation = html.match(/<nav id="settingsSectionNav"[^>]*>(.*?)<\/nav>/s)?.[1];
  assert.ok(settingsNavigation);
  const targets = [...settingsNavigation.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
  assert.equal(targets.length, 6);
  for (const id of targets) assert.match(html, new RegExp(`<details id="${id}"`));

  const { context, nodes } = popupRuntime(
    source,
    {},
    'chrome-extension://test/popup.html?mode=side',
  );
  context.history = {
    replaceState(_state, _title, href) {
      context.location.href = href;
    },
  };
  const panel = vm.runInContext('document.getElementById("customRulesPanel")', context);
  const summary = vm.runInContext('document.getElementById("rulesSummary")', context);
  panel.querySelector = (selector) => (selector === 'summary' ? summary : null);
  let prevented = false;
  nodes.get('settingsSectionNav').dispatch('click', {
    button: 0,
    target: { closest: () => ({ hash: '#customRulesPanel' }) },
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(panel.open, true);
  assert.equal(vm.runInContext('document.activeElement.id', context), summary.id);
  assert.equal(
    context.location.href,
    'chrome-extension://test/popup.html?mode=side#customRulesPanel',
  );
  nodes.get('tab-job').click();
  assert.equal(context.location.href, 'chrome-extension://test/popup.html?mode=side');
});

test('a direct Settings link opens its disclosure even when page inspection fails', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(
    source,
    {
      runtime: {
        async sendMessage(message) {
          if (message.action === 'getSettings') return { ok: true, settings: { connected: false } };
          if (message.action === 'inspect') throw new Error('Page unavailable');
          return { ok: true };
        },
      },
    },
    'chrome-extension://test/popup.html#customRulesPanel',
  );
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('state.activeTab', context), 'settings');
  assert.equal(nodes.get('panel-settings').hidden, false);
  assert.equal(nodes.get('customRulesPanel').open, true);
});

test('the connection prompt focuses the available pairing control', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  vm.runInContext("state.nextAction = 'settings'; state.settings.needsReconnect = false;", context);
  nodes.get('nextAction').click();
  assert.equal(nodes.get('settingsPanel').open, true);
  assert.equal(vm.runInContext('document.activeElement.id', context), 'pairFromWebBtn');
  vm.runInContext('state.settings.needsReconnect = true;', context);
  nodes.get('nextAction').click();
  assert.equal(vm.runInContext('document.activeElement.id', context), 'reconnectBtn');
});

test('popup script covers the additive insight, editing, history, copy, and rescan contracts', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  for (const field of [
    'employmentTypes',
    'workplaceType',
    'salary',
    'validThrough',
    'seniority',
    'skills',
    'completeness',
    'signals',
  ]) {
    assert.match(source, new RegExp(`raw\\.${field}`));
  }
  assert.match(source, /const MAX_RECENT_JOBS = 5;/);
  assert.match(source, /storage\?\.local/);
  assert.match(source, /navigator\.clipboard\?\.writeText/);
  assert.match(source, /send\('inspect'\)/);
  assert.match(source, /send\('save',\s*\{\s*job: state\.job/);
  assert.match(source, /send\('markApplied', \{ job: state\.job/);
  assert.match(source, /send\('importAndAiApply',/);
  assert.match(source, /send\('recommendResumes',/);
  assert.match(source, /isTypingTarget\(event\.target\)/);
  assert.match(source, /isTypingTarget\(document\.activeElement\)/);
  assert.match(source, /state\.tracking && state\.canDisableTracking/);
});

test('popup sanitizes copied URLs, normalizes the final insight contract, and derives deadlines locally', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);
  const sanitized = vm.runInContext(
    `sanitizeJobUrl('https://user:pass@example.com/jobs/42?jobId=42&utm_source=mail&token=secret#candidate')`,
    context,
  );
  assert.equal(sanitized, 'https://example.com/jobs/42?jobId=42');
  assert.equal(
    vm.runInContext(
      `sanitizeJobUrl('https://boards.greenhouse.io/embed/job_app?for=acme&token=12345&utm_source=mail')`,
      context,
    ),
    'https://boards.greenhouse.io/embed/job_app?for=acme&token=12345',
  );
  assert.equal(
    vm.runInContext(
      `sanitizeJobUrl('https://jobs.example.com/opening?ref=role-42&source=internal')`,
      context,
    ),
    'https://jobs.example.com/opening?ref=role-42&source=internal',
  );

  const insights = JSON.parse(
    vm.runInContext(
      `JSON.stringify(normalizeInsights({ insights: {
        salary: { value: 135000, min: 120000, max: 150000, currency: 'USD', unit: 'year' },
        completeness: 0.84,
        signals: ['one', 'two', 'three', 'four', 'five', 'six', 'seven']
      }}))`,
      context,
    ),
  );
  assert.equal(insights.completeness, 84);
  assert.equal(insights.signals.length, 6);
  assert.match(insights.salary, /120,000/);
  assert.match(insights.salary, /150,000/);
  assert.match(insights.salary, /year/);
  const currencyUnknown = vm.runInContext(
    `salaryLabel({ value: 135000, currency: '', unit: 'year' })`,
    context,
  );
  assert.doesNotMatch(currencyUnknown, /\$/);
  assert.match(currencyUnknown, /135,000/);

  const deadline = JSON.parse(
    vm.runInContext(
      `JSON.stringify(deadlineInfo('2030-01-10', new Date(2030, 0, 8, 12)))`,
      context,
    ),
  );
  assert.equal(deadline.days, 2);
  assert.match(deadline.warning, /2 days/);
  const expired = JSON.parse(
    vm.runInContext(
      `JSON.stringify(deadlineInfo('2030-01-07', new Date(2030, 0, 8, 12)))`,
      context,
    ),
  );
  assert.equal(expired.tone, 'danger');
  assert.match(expired.warning, /passed 1 day ago/);
  assert.equal(
    vm.runInContext(`deadlineInfo('2030-02-30', new Date(2030, 0, 8, 12))`, context),
    null,
  );
  const expiredAction = JSON.parse(
    vm.runInContext(
      `(state.job = { title: 'Engineer' }, state.settings.connected = true, state.currentStatus = 'untracked', JSON.stringify(nextActionDetails(deadlineInfo('2030-01-07', new Date(2030, 0, 8, 12)))))`,
      context,
    ),
  );
  assert.equal(expiredAction.action, 'rescan');
  assert.equal(expiredAction.label, 'Verify this posting');
  assert.equal(
    await vm.runInContext(
      `(async () => {
        navigator.clipboard.writeText = async () => { throw new Error('permission denied'); };
        let usedFallback = false;
        document.execCommand = () => { usedFallback = true; return true; };
        await writeClipboard('safe summary');
        return usedFallback;
      })()`,
      context,
    ),
    true,
  );
});

test('popup treats every pipeline status as tracked with per-status labels', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  const labels = JSON.parse(
    vm.runInContext(
      `JSON.stringify(['saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn', 'untracked'].map((status) => statusLabel(status, false)))`,
      context,
    ),
  );
  assert.deepEqual(labels, [
    'Saved',
    'Applied',
    'Interviewing',
    'Offer',
    'Rejected',
    'Withdrawn',
    'Not tracked',
  ]);
  assert.equal(vm.runInContext(`statusLabel('interviewing', true)`, context), 'Queued');

  for (const status of ['interviewing', 'offer', 'rejected', 'withdrawn']) {
    const details = JSON.parse(
      vm.runInContext(
        `(state.job = { title: 'Engineer' }, state.settings.connected = true, state.currentStatus = '${status}', JSON.stringify(nextActionDetails(null)))`,
        context,
      ),
    );
    assert.equal(details.action, 'openApp');
    assert.match(details.hint, new RegExp(`recorded as ${status}`));
    vm.runInContext(`syncControls()`, context);
    assert.equal(nodes.get('save').disabled, false);
    assert.equal(nodes.get('save').textContent, 'Update job details');
    assert.equal(nodes.get('applied').disabled, true);
  }

  vm.runInContext(`(state.currentStatus = 'saved', syncControls())`, context);
  assert.equal(nodes.get('save').disabled, false);
  assert.equal(nodes.get('applied').disabled, false);
  vm.runInContext(`(state.currentStatus = 'applied', syncControls())`, context);
  assert.equal(nodes.get('applied').disabled, true);
  assert.equal(nodes.get('applied').textContent, 'Applied');
  vm.runInContext(`(state.currentStatus = 'untracked', syncControls())`, context);
  assert.equal(nodes.get('save').disabled, false);
  assert.equal(nodes.get('save').textContent, 'Save to pipeline');
  assert.equal(nodes.get('applied').disabled, false);
});

test('popup surfaces the capture match score as an insight fact', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  vm.runInContext(
    `render({ job: { title: 'Engineer', company: 'Northstar' }, status: { status: 'saved', matchScore: 82.4, matchVerdict: 'strong' } })`,
    context,
  );
  const factText = (fact) => (fact.children || []).map((child) => child.textContent).join('');
  const facts = nodes.get('insightFacts').children.map(factText);
  assert.ok(facts.includes('Match: 82% (strong)'), `facts were ${JSON.stringify(facts)}`);

  vm.runInContext(`render({ job: { title: 'Engineer' }, status: { status: 'saved' } })`, context);
  const cleared = nodes.get('insightFacts').children.map(factText);
  assert.ok(!cleared.some((fact) => fact.startsWith('Match:')));
});

test('popup retry clears rejected updates instead of counting them as queued forever', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  const sent = [];
  let flushResult = { ok: true, delivered: 0, remaining: 1, deadLettered: 1 };
  let recoveryResult = {
    ok: true,
    restored: 1,
    remainingDeadLetters: 0,
    queueCount: 1,
    sync: { delivered: 1, remaining: 0, deadLettered: 0 },
  };
  chrome.runtime.sendMessage = async (message) => {
    if (['flushOutbox', 'retryDeadLetters'].includes(message.action)) sent.push(message.action);
    if (message.action === 'flushOutbox') return flushResult;
    if (message.action === 'retryDeadLetters') return recoveryResult;
    return { ok: true };
  };
  const settle = async () => {
    for (let attempt = 0; attempt < 20 && vm.runInContext(`state.busy`, context); attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  // Let the popup's own initialize() pass finish so its render() cannot overwrite the status line.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  nodes.get('retry').click();
  await settle();
  assert.deepEqual(sent, ['flushOutbox', 'retryDeadLetters']);
  assert.equal(vm.runInContext(`state.outboxCount`, context), 0);
  assert.equal(nodes.get('outbox').hidden, true);
  assert.equal(nodes.get('status').textContent, 'Queued updates are synced.');

  sent.length = 0;
  recoveryResult = {
    ok: true,
    restored: 1,
    remainingDeadLetters: 0,
    queueCount: 1,
    sync: { delivered: 0, remaining: 1, deadLettered: 1 },
  };
  nodes.get('retry').click();
  await settle();
  assert.deepEqual(sent, ['flushOutbox', 'retryDeadLetters']);
  assert.equal(
    nodes.get('status').textContent,
    '1 update rejected by Linear Job still needs attention.',
  );
  assert.equal(nodes.get('status').className, 'warn');

  sent.length = 0;
  flushResult = { ok: true, delivered: 1, remaining: 0, deadLettered: 0 };
  nodes.get('retry').click();
  await settle();
  assert.deepEqual(sent, ['flushOutbox'], 'a clean flush never touches the dead-letter store');
  assert.equal(nodes.get('status').textContent, 'Queued updates are synced.');
});

test('popup keeps at most five sanitized recent jobs and suppresses shortcuts while typing', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);
  const recents = JSON.parse(
    await vm.runInContext(
      `(async () => {
        state.recentJobs = [];
        for (let index = 0; index < 7; index += 1) {
          await recordRecentJob({
            title: 'Role ' + index,
            company: 'Northstar',
            location: 'Remote',
            url: 'https://jobs.example/' + index + '?utm_source=test'
          });
        }
        return JSON.stringify(state.recentJobs);
      })()`,
      context,
    ),
  );
  assert.equal(recents.length, 5);
  assert.equal(recents[0].title, 'Role 6');
  assert.equal(recents[4].title, 'Role 2');
  assert.ok(recents.every((job) => !job.url.includes('utm_source')));
  assert.equal(vm.runInContext(`isTypingTarget({ tagName: 'INPUT' })`, context), true);
  assert.equal(vm.runInContext(`isTypingTarget({ tagName: 'TEXTAREA' })`, context), true);
  assert.equal(vm.runInContext(`isTypingTarget({ tagName: 'BUTTON' })`, context), false);
});

test('popup normalizes salary breakdown into annualized and hourly rates', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);

  const hourly = JSON.parse(
    vm.runInContext(
      `JSON.stringify(normalizeSalaryBreakdown({ min: 50, max: 70, currency: 'USD', unit: 'hour' }))`,
      context,
    ),
  );
  assert.match(hourly.annual, /104,000/);
  assert.match(hourly.annual, /145,600/);
  assert.match(hourly.hourly, /50/);
  assert.match(hourly.hourly, /70/);
  assert.equal(hourly.isDisclosed, true);

  const annual = JSON.parse(
    vm.runInContext(
      `JSON.stringify(normalizeSalaryBreakdown({ min: 120000, max: 150000, currency: 'USD', unit: 'year' }))`,
      context,
    ),
  );
  assert.match(annual.annual, /120,000/);
  assert.match(annual.hourly, /58/);
  assert.match(annual.hourly, /72/);
  assert.equal(annual.isDisclosed, true);
});

test('popup generates RFC 5545 iCalendar (.ics) exports', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);

  const ics = vm.runInContext(
    `generateIcsCalendar({ title: 'Senior Engineer', company: 'Acme Corp', canonicalUrl: 'https://acme.com/jobs/1' }, 'Interview round 1')`,
    context,
  );
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /VERSION:2\.0/);
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /SUMMARY:Follow up: Senior Engineer at Acme Corp/);
  assert.match(ics, /Interview round 1/);
  assert.match(ics, /END:VEVENT/);
  assert.match(ics, /END:VCALENDAR/);

  const escapedIcs = vm.runInContext(
    `generateIcsCalendar({ title: 'Staff, Core; Eng', company: 'Acme\\\\Labs', canonicalUrl: 'https://acme.com/jobs/1' }, 'Line 1\\nLine 2; comma, here')`,
    context,
  );
  assert.match(escapedIcs, /SUMMARY:Follow up: Staff\\, Core\\; Eng at Acme\\\\Labs/);
  assert.match(escapedIcs, /Notes:\\nLine 1 Line 2\\; comma\\, here/);
});

test('popup generates quick outreach and elevator pitches', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);

  const pitches = JSON.parse(
    vm.runInContext(
      `JSON.stringify(generatePitches({ title: 'Product Lead', company: 'Linear', insights: { skills: ['Roadmapping', 'TypeScript', 'Design Systems'] } }))`,
      context,
    ),
  );
  assert.match(pitches.inMail, /Linear/);
  assert.match(pitches.inMail, /Product Lead/);
  assert.match(pitches.elevator, /Roadmapping/);
  assert.match(pitches.salary, /Linear/);
});

test('popup filters recent jobs by search keywords and status pills', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);

  vm.runInContext(
    `state.recentJobs = [
      { title: 'Frontend Engineer', company: 'Linear', location: 'Remote', status: 'saved', url: 'https://linear.app/1' },
      { title: 'Backend Engineer', company: 'Stripe', location: 'San Francisco', status: 'applied', url: 'https://stripe.com/1' },
      { title: 'Fullstack Dev', company: 'Vercel', location: 'Remote', status: 'interviewing', url: 'https://vercel.com/1' },
    ];`,
    context,
  );

  let filtered = JSON.parse(
    vm.runInContext(
      `(recentSearchTerm = 'stripe', recentStatusFilter = 'all', JSON.stringify(filterRecentJobs()))`,
      context,
    ),
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].company, 'Stripe');

  filtered = JSON.parse(
    vm.runInContext(
      `(recentSearchTerm = '', recentStatusFilter = 'applied', JSON.stringify(filterRecentJobs()))`,
      context,
    ),
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].status, 'applied');

  filtered = JSON.parse(
    vm.runInContext(
      `(recentSearchTerm = 'remote', recentStatusFilter = 'all', JSON.stringify(filterRecentJobs()))`,
      context,
    ),
  );
  assert.equal(filtered.length, 2);
});

test('the panel follows popup appearance changes and clears a removed app theme', async () => {
  let onChanged;
  const { context } = popupRuntime(await readFile(popupScriptUrl, 'utf8'), {
    storage: {
      onChanged: {
        addListener(listener) {
          onChanged = listener;
        },
      },
    },
  });
  const cache = new Map();
  context.localStorage = {
    setItem: (key, value) => cache.set(key, value),
    removeItem: (key) => cache.delete(key),
  };
  const root = context.document.documentElement;
  onChanged({ linearJobAppTheme: { newValue: 'dark' } }, 'local');
  assert.equal(root.style.colorScheme, 'dark');
  onChanged(
    { linearJobTheme: { newValue: 'light' }, linearJobAccent: { newValue: 'teal' } },
    'local',
  );
  assert.equal(root.style.colorScheme, 'light');
  assert.equal(root.dataset.accent, 'teal');
  onChanged({ linearJobTheme: { newValue: 'system' } }, 'local');
  assert.equal(root.style.colorScheme, 'dark');
  onChanged({ linearJobAppTheme: {} }, 'local');
  assert.equal(root.style.colorScheme, 'light dark');
  assert.equal(cache.has('linearJobAppTheme'), false);
});

test('theme toggle cycles between system, dark, and light modes', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);

  vm.runInContext(`applyTheme('dark')`, context);
  assert.equal(
    vm.runInContext(`document.documentElement.attributes['data-theme']`, context),
    'dark',
  );

  vm.runInContext(`applyTheme('light')`, context);
  assert.equal(
    vm.runInContext(`document.documentElement.attributes['data-theme']`, context),
    'light',
  );

  vm.runInContext(`applyTheme('system')`, context);
  assert.equal(
    vm.runInContext(`document.documentElement.attributes['data-theme']`, context),
    undefined,
  );
});
test('popup AI Apply toggle asks for HTTPS access from the click and renders the current run', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { nodes, chrome } = popupRuntime(
    source,
    {},
    'chrome-extension://test/popup.html?setup=ai-apply',
  );
  const flush = async () => {
    for (let attempt = 0; attempt < 20; attempt += 1)
      await new Promise((resolve) => setImmediate(resolve));
  };
  await flush();
  const requested = [];
  const sent = [];
  let grant = false;
  let aiState = {
    ok: true,
    enabled: false,
    permission: false,
    connected: true,
    status: { enabled: true, mode: 'auto', queued: 3, needsUser: 1 },
    active: null,
    last: null,
    pausedUntil: 0,
    appUrl: 'https://linearbits.com/jobs/apply/ai',
  };
  chrome.permissions.request = async (value) => {
    requested.push(value);
    return grant;
  };
  chrome.runtime.sendMessage = async (message) => {
    if (String(message.action).startsWith('aiApply:')) sent.push(message);
    if (message.action === 'aiApply:getState') return aiState;
    if (message.action === 'aiApply:setEnabled') {
      aiState = {
        ...aiState,
        enabled: message.enabled,
        permission: true,
        active: {
          title: 'Platform Engineer',
          company: 'Acme',
          step: 'Filling the application form',
        },
      };
      return aiState;
    }
    return { ok: true };
  };

  nodes.get('aiApplyToggle').click();
  await flush();
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(requested), [{ origins: ['https://*/*'] }]);
  assert.deepEqual(plain(sent), [], 'a declined permission never turns the runner on');
  assert.match(nodes.get('status').textContent, /needs access to HTTPS sites/);

  grant = true;
  nodes.get('aiApplyToggle').click();
  await flush();
  assert.deepEqual(plain(sent), [{ action: 'aiApply:setEnabled', enabled: true }]);
  assert.equal(nodes.get('aiApplyToggle').getAttribute('aria-checked'), 'true');
  assert.equal(nodes.get('aiApplyToggle').textContent, 'Turn off');
  assert.equal(nodes.get('aiApplyState').textContent, 'Applying now');
  assert.equal(nodes.get('aiApplyRun').hidden, false);
  assert.equal(
    nodes.get('aiApplyRun').textContent,
    'Platform Engineer at Acme: Filling the application form',
  );
  assert.equal(nodes.get('aiApplyQueue').textContent, '3 queued · 1 needs you · Auto mode');
});

test('popup 4-tab workspace, Posting Health (F6), Policy Radar (F10), and Command Palette (F15) work cleanly', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);

  // 1. Role · Apply · Track · Settings update aria-selected, tabIndex, and hidden="until-found"
  for (const tabName of ['apply', 'track', 'settings', 'job']) {
    vm.runInContext(`activateTab('${tabName}', false)`, context);
    assert.equal(vm.runInContext(`state.activeTab`, context), tabName);
  }
  vm.runInContext(`activateTab('apply', false)`, context);
  assert.equal(nodes.get('tab-apply').getAttribute('aria-selected'), 'true');
  assert.equal(nodes.get('tab-job').getAttribute('aria-selected'), 'false');
  assert.equal(nodes.get('panel-job').getAttribute('hidden'), 'until-found');
  vm.runInContext(`activateTab('unknown', false)`, context);
  assert.equal(vm.runInContext(`state.activeTab`, context), 'job');

  // 2. Posting Health & Policy Radar flag visa sponsorship dealbreaker against user preferences
  vm.runInContext(
    `state.bootstrap = { profileSummary: { requiresSponsorship: true } };
     render({
       job: {
         title: 'Principal Engineer',
         company: 'Apex Corp',
         insights: {
           postingHealth: {
             score: 42,
             riskLevel: 'high',
             ageDays: 88,
             flags: [{ code: 'stale_posting', severity: 'high', message: 'Open 88 days' }]
           },
           policySignals: {
             sponsorship: 'no',
             clearance: 'TS/SCI',
             citizenshipRequired: true
           }
         }
       },
       status: { status: 'untracked' }
     });`,
    context,
  );
  assert.equal(nodes.get('postingHealthCard').hidden, false);
  assert.match(nodes.get('postingHealthBadge').textContent, /Unverified/);
  assert.equal(nodes.get('policyRadarCard').hidden, false);
  assert.equal(nodes.get('policyRadarBadge').textContent, 'Mismatch Alert');
  assert.equal(nodes.get('policyRadarAlert').hidden, false);

  // 3. Command Palette filters commands by query
  nodes.get('commandPaletteInput').value = 'cover letter';
  vm.runInContext(`renderCommandPalette()`, context);
  assert.ok(nodes.get('commandPaletteList').children.length >= 1);
  assert.match(
    nodes.get('commandPaletteList').children[0].children[0].children[0].textContent,
    /cover letter/i,
  );
});

test('popup never invents profile skills and shows an honest fit ring', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  const job = `{ title: 'Engineer', company: 'Northstar', insights: { skills: ['TypeScript', 'Go', 'Kafka', 'React'] } }`;

  vm.runInContext(
    `state.bootstrap = null; render({ job: ${job}, status: { status: 'saved' } })`,
    context,
  );
  assert.equal(vm.runInContext(`state.skillMatch`, context), null);
  assert.equal(nodes.get('matchedSkillsGroup').hidden, true);
  assert.equal(nodes.get('missingSkillsGroup').hidden, true);
  assert.equal(nodes.get('skillsProfileHint').hidden, false);
  assert.equal(nodes.get('skills').children.length, 4);
  assert.equal(nodes.get('fitRing').hidden, true, 'no profile and no score means no ring');

  vm.runInContext(
    `state.bootstrap = { profileSummary: { skills: ['typescript', 'React'] } }; render({ job: ${job}, status: { status: 'saved' } })`,
    context,
  );
  assert.deepEqual(JSON.parse(vm.runInContext(`JSON.stringify(state.skillMatch)`, context)), {
    matched: 2,
    total: 4,
  });
  assert.equal(nodes.get('matchedSkills').children.length, 2);
  assert.equal(nodes.get('missingSkills').children.length, 2);
  assert.equal(nodes.get('skillsMatchBadge').textContent, '2/4 on profile');
  assert.equal(nodes.get('fitRing').hidden, false);
  assert.equal(nodes.get('fitRingValue').textContent, '50');
  assert.equal(nodes.get('fitRingLabel').textContent, 'Skills');

  vm.runInContext(`render({ job: ${job}, status: { status: 'saved', matchScore: 81 } })`, context);
  assert.equal(nodes.get('fitRingValue').textContent, '81');
  assert.equal(nodes.get('fitRingLabel').textContent, 'Fit');
  assert.equal(nodes.get('fitRingArc').getAttribute('stroke-dasharray'), '81 100');
});

test('popup hero chips summarize pay, workplace, level, and deadline compactly', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  assert.equal(
    vm.runInContext(
      `compactSalary({ insights: { salary: { min: 165000, max: 205000, currency: 'USD', unit: 'year' } } })`,
      context,
    ),
    '$165K–$205K/yr',
  );
  assert.equal(
    vm.runInContext(
      `compactSalary({ insights: { salary: { value: 55, currency: 'USD', unit: 'hour' } } })`,
      context,
    ),
    '$55/hr',
  );
  assert.equal(vm.runInContext(`compactSalary({ insights: { salary: '$100k' } })`, context), '');

  vm.runInContext(
    `render({ job: { title: 'Engineer', company: 'Northstar', insights: {
      workplaceType: 'Remote', seniority: 'Senior', employmentTypes: ['Full-time'],
      salary: { min: 165000, max: 205000, currency: 'USD', unit: 'year' }
    } }, status: { status: 'untracked' } })`,
    context,
  );
  const chips = nodes.get('heroChips').children.map((chip) => chip.textContent);
  assert.deepEqual(chips, ['Remote', '$165K–$205K/yr', 'Senior', 'Full-time']);
  assert.equal(nodes.get('paySummary').textContent, '$165K–$205K/yr');
});

test('popup highlights the next action button instead of duplicating it', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  vm.runInContext(
    `state.settings.connected = true; render({ job: { title: 'Engineer', company: 'Northstar' }, status: { status: 'untracked' } })`,
    context,
  );
  assert.equal(vm.runInContext(`state.nextAction`, context), 'save');
  assert.equal(nodes.get('nextAction').hidden, true);
  vm.runInContext(`render({ job: null, status: { status: 'untracked' } })`, context);
  assert.equal(vm.runInContext(`state.nextAction`, context), 'rescan');
  assert.equal(nodes.get('nextAction').hidden, false);
});

test('popup quick-copy snippets are stored locally, deduplicated by name, and copied in one click', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, storageValues } = popupRuntime(source);
  const copied = [];
  vm.runInContext(
    `navigator.clipboard.writeText = async (text) => { globalThis.__copied.push(text); }`,
    Object.assign(context, { __copied: copied }),
  );
  for (const [label, value] of [
    ['Portfolio', 'https://taylor.example'],
    ['Notice period', '2 weeks'],
    ['portfolio', 'https://taylor.example/work'],
  ]) {
    nodes.get('snippetLabelInput').value = label;
    nodes.get('snippetValueInput').value = value;
    await vm.runInContext(`addSnippet()`, context);
  }
  const stored = storageValues.linearJobSnippetsV1;
  assert.equal(stored.length, 2);
  assert.equal(stored[0].value, 'https://taylor.example/work');
  assert.equal(nodes.get('snippetsList').children.length, 2);
  assert.equal(nodes.get('snippetsCount').textContent, '2');
  assert.equal(nodes.get('snippetsEmpty').hidden, true);

  nodes.get('snippetLabelInput').value = '';
  nodes.get('snippetValueInput').value = 'orphan';
  await vm.runInContext(`addSnippet()`, context);
  assert.equal(storageValues.linearJobSnippetsV1.length, 2, 'a snippet needs a name');

  nodes.get('snippetsList').children[1].children[0].click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(copied, ['2 weeks']);
  assert.match(nodes.get('status').textContent, /Copied “Notice period”/);

  nodes.get('commandPaletteInput').value = 'snippet';
  vm.runInContext(`renderCommandPalette()`, context);
  assert.equal(nodes.get('commandPaletteList').children.length >= 2, true);
});

test('popup weekly goal counts applied days, streaks, and due follow-ups', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, storageValues } = popupRuntime(source);
  // Wednesday 2030-01-09 noon local time
  const now = new Date(2030, 0, 9, 12);
  const at = (day, hour = 10) => new Date(2030, 0, day, hour).toISOString();
  storageValues.linearJobActivityV1 = [
    { at: at(7), status: 'applied', key: 'a' },
    { at: at(8), status: 'applied', key: 'b' },
    { at: at(8, 15), status: 'applied', key: 'c' },
    { at: at(9), status: 'applied', key: 'd' },
    { at: at(9), status: 'saved', key: 'e' },
    { at: at(5), status: 'applied', key: 'last-week' },
  ];
  storageValues.linearJobReminders = {
    due: {
      fingerprint: 'due',
      title: 'Staff Engineer',
      company: 'Acme',
      canonicalUrl: 'https://acme.example/1',
      targetDate: at(9, 9),
    },
    later: {
      fingerprint: 'later',
      title: 'Later',
      company: 'Beta',
      canonicalUrl: 'https://beta.example/1',
      targetDate: at(20),
    },
  };
  storageValues.linearJobWeeklyGoal = 5;
  await vm.runInContext(`loadWeeklyGoal()`, context);
  await vm.runInContext(`renderToday(new Date(${now.getTime()}))`, context);

  assert.equal(nodes.get('goalRingValue').textContent, '4');
  assert.equal(nodes.get('goalHeadline').textContent, '4 of 5 applications this week');
  assert.match(nodes.get('goalSubline').textContent, /1 today, 1 to go/);
  assert.equal(nodes.get('streakValue').textContent, '3');
  assert.equal(nodes.get('goalRingArc').getAttribute('stroke-dasharray'), '80 100');
  const bars = nodes.get('weekBars').children.map((bar) => bar.dataset.count);
  assert.deepEqual(bars, ['1', '2', '1', '0', '0', '0', '0']);
  assert.equal(nodes.get('dueFollowUps').hidden, false);
  assert.equal(nodes.get('dueFollowUpsList').children.length, 1);
  assert.equal(nodes.get('trackTabBadge').textContent, '1');

  await vm.runInContext(`setWeeklyGoal(4)`, context);
  assert.equal(storageValues.linearJobWeeklyGoal, 4);
  assert.equal(nodes.get('goalSummary').textContent, '4 / week');
});

test('popup shows what is new once after an upgrade and never on a fresh install', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, storageValues, chrome } = popupRuntime(source);
  await new Promise((resolve) => setTimeout(resolve, 0));
  chrome.runtime.getManifest = () => ({ version: '0.9.0' });
  const card = nodes.get('whatsNewCard') || vm.runInContext(`elements.whatsNewCard`, context);
  card.hidden = true;

  // No recorded version (fresh install, or one the worker hasn't seen): stay quiet.
  delete storageValues.linearJobSeenVersion;
  await vm.runInContext(`maybeShowWhatsNew()`, context);
  assert.equal(card.hidden, true, 'fresh install skips the card');
  assert.equal(storageValues.linearJobSeenVersion, '0.9.0');

  // The worker recorded the version an update came from.
  storageValues.linearJobSeenVersion = '0.8.0';
  await vm.runInContext(`maybeShowWhatsNew()`, context);
  assert.equal(card.hidden, false, 'an update from 0.8.0 shows it');
  assert.equal(nodes.get('whatsNewList').children.length, 5);
  nodes.get('dismissWhatsNew').click();
  assert.equal(card.hidden, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(storageValues.linearJobSeenVersion, '0.9.0');

  card.hidden = true;
  await vm.runInContext(`maybeShowWhatsNew()`, context);
  assert.equal(card.hidden, true, 'shown once per version');
});

test('popup explains pages Chrome will not let it read and links Learn only where users can go', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);
  assert.match(
    vm.runInContext(
      `friendlyInspectError(new Error('Cannot access contents of url "chrome://newtab/". Extension manifest must request permission to access this host.'))`,
      context,
    ),
    /doesn’t let extensions read this page/,
  );
  assert.equal(
    vm.runInContext(`friendlyInspectError(new Error('Network down'))`, context),
    'Network down',
  );
  const availability = JSON.parse(
    vm.runInContext(
      `(() => {
        const urls = ['https://linearbits.com/learn/tech?q=Go', 'https://linearbits.com/learn/articles?x=1', 'https://linearbits.com/learn/dojo'];
        learnFlags = null;
        const off = urls.map(learnUrlAvailable);
        learnFlags = { tech: true };
        const on = urls.map(learnUrlAvailable);
        return JSON.stringify({ off, on });
      })()`,
      context,
    ),
  );
  assert.deepEqual(availability, { off: [false, false, true], on: [true, false, true] });
});

test('popup offers Undo only for a change between tracked stages', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);
  const offers = JSON.parse(
    vm.runInContext(
      `state.job = { title: 'Engineer' };
       JSON.stringify([
         Boolean(undoStageAction('untracked', 'saved')),
         Boolean(undoStageAction('saved', 'applied')),
         Boolean(undoStageAction('applied', 'applied')),
         Boolean(undoStageAction('interviewing', 'offer')),
       ])`,
      context,
    ),
  );
  assert.deepEqual(offers, [false, true, false, true]);
  assert.equal(
    vm.runInContext(`learnSkillUrl('Kubernetes & Helm')`, context),
    'https://linearbits.com/learn/tech?q=Kubernetes%20%26%20Helm',
  );
});

test('popup checks the jobs database: a confident match links the save, a possible one waits for a pick', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  let answer = {};
  const asked = [];
  chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'catalogMatch') {
      asked.push(message.job.title);
      return { ok: true, ...answer };
    }
    return { ok: true };
  };
  const job = {
    title: 'Staff Engineer',
    company: 'Acme',
    canonicalUrl: 'https://jobs.acme.example/staff',
    detection: { confidence: 0.9 },
    insights: { skills: ['Go'] },
    post: {
      author: 'Priya Raman',
      authorHeadline: 'Engineering Manager at Acme',
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:1',
      roles: ['Staff Engineer', 'Design Engineer'],
    },
  };
  vm.runInContext(`state.settings.connected = true;`, context);
  context.__job = job;

  answer = {
    matched: true,
    confidence: 'exact',
    matchedBy: 'atsId',
    job: {
      id: '7c1d4f2e-0000-4000-8000-000000000001',
      title: 'Staff Engineer',
      workMode: 'Remote',
    },
    company: { name: 'Acme', openRoles: 4 },
    companyRoles: [{ id: '7c1d4f2e-0000-4000-8000-000000000002', title: 'Design Engineer' }],
  };
  vm.runInContext(`state.job = __job; render({ job: __job });`, context);
  for (let attempt = 0; attempt < 10; attempt += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(asked, ['Staff Engineer']);
  assert.equal(nodes.get('catalogMatch').hidden, false);
  assert.equal(nodes.get('catalogMatch').dataset.state, 'matched');
  assert.equal(nodes.get('catalogTitle').textContent, 'Already in our jobs database');
  assert.equal(nodes.get('catalogOpen').hidden, false);
  assert.equal(
    vm.runInContext(`state.job.catalogJobId`, context),
    '7c1d4f2e-0000-4000-8000-000000000001',
  );
  assert.equal(nodes.get('catalogMore').hidden, false);
  assert.equal(nodes.get('catalogMoreSummary').textContent, 'Acme has 4 open roles with us');
  assert.equal(nodes.get('postStrip').hidden, false);
  assert.equal(nodes.get('postAuthor').textContent, 'Priya Raman');
  assert.equal(nodes.get('postRoles').childElementCount, 2);

  // A re-render of the same job (after a save or stage change) keeps the answer without asking again.
  vm.runInContext(`render({ job: state.job });`, context);
  for (let attempt = 0; attempt < 10; attempt += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(asked, ['Staff Engineer']);
  assert.equal(nodes.get('catalogMatch').dataset.state, 'matched');

  // Correcting the company drops the link made for the old identity before asking again.
  answer = { matched: false, confidence: 'none' };
  vm.runInContext(
    `state.job = { ...state.job, company: 'Acme Health' }; render({ job: state.job });`,
    context,
  );
  assert.equal(
    vm.runInContext(`state.job.catalogJobId`, context),
    '',
    'a stale link never rides along',
  );
  for (let attempt = 0; attempt < 10; attempt += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nodes.get('catalogMatch').dataset.state, 'new');

  answer = {
    matched: true,
    confidence: 'possible',
    matchedBy: 'title',
    job: { id: '7c1d4f2e-0000-4000-8000-000000000005' },
    candidates: [
      { id: '7c1d4f2e-0000-4000-8000-000000000005', title: 'Staff Engineer, Platform' },
      { id: '7c1d4f2e-0000-4000-8000-000000000006', title: 'Staff Engineer' },
    ],
  };
  const second = { ...job, title: 'Staff Engineer II', catalogJobId: '' };
  context.__job = second;
  vm.runInContext(`state.job = __job; render({ job: __job });`, context);
  for (let attempt = 0; attempt < 10; attempt += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nodes.get('catalogMatch').dataset.state, 'possible');
  assert.equal(
    vm.runInContext(`state.job.catalogJobId`, context),
    '',
    'a possible match never links on its own',
  );
  const list = nodes.get('catalogCandidates');
  assert.equal(list.childElementCount, 2);
  const pick = list.children[1].children[1];
  pick.click();
  assert.equal(
    vm.runInContext(`state.job.catalogJobId`, context),
    '7c1d4f2e-0000-4000-8000-000000000006',
  );
  assert.equal(pick.textContent, 'Linked');

  answer = { matched: false, confidence: 'none', unavailable: true };
  context.__job = { ...job, title: 'Third role' };
  vm.runInContext(`state.job = __job; render({ job: __job });`, context);
  for (let attempt = 0; attempt < 10; attempt += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nodes.get('catalogMatch').hidden, true, 'an older API hides the card');

  context.__job = { ...job, title: 'Weak', detection: { confidence: 0.3 } };
  vm.runInContext(`state.job = __job; render({ job: __job });`, context);
  assert.equal(nodes.get('catalogMatch').hidden, true, 'pages that are not jobs are not looked up');
});

test('pipeline filters reset together and preserve long job titles and partial counts', async () => {
  const { context, nodes, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  const requests = [];
  const title =
    'Principal software engineer, data platforms and distributed infrastructure, observability tooling';
  chrome.runtime.sendMessage = async (message) => {
    requests.push(message);
    return { ok: true, total: 60, items: Array.from({ length: 25 }, () => ({ title })) };
  };
  const search = nodes.get('pipelineSearchInput');
  const stage = nodes.get('pipelineStatusFilter');
  const reset = nodes.get('pipelineClearFilters');
  const types = nodes.get('pipelineTypeFilter');
  const all = context.document.createElement('button');
  const contract = context.document.createElement('button');
  all.dataset.empType = 'all';
  contract.dataset.empType = 'contract';
  types.append(all, contract);
  search.value = 'infra';
  stage.value = 'applied';
  vm.runInContext("state.pipelineEmpType = 'contract'", context);
  await vm.runInContext('loadSyncedPipeline()', context);
  assert.equal(reset.hidden, false);
  assert.equal(nodes.get('pipelineCountBadge').textContent, '25 of 60');
  assert.equal(nodes.get('pipelineList').children[0].children[0].children[0].textContent, title);
  const pendingSearch = {};
  let canceled;
  context.setTimeout = () => pendingSearch;
  context.clearTimeout = (handle) => {
    canceled = handle;
  };
  search.value = 'new query';
  search.dispatch('input');
  reset.click();
  await new Promise(setImmediate);
  assert.equal(canceled, pendingSearch);
  assert.equal(search.value, '');
  assert.equal(stage.value, 'all');
  assert.equal(context.document.activeElement, search);
  assert.equal(all.getAttribute('aria-pressed'), 'true');
  assert.equal(contract.getAttribute('aria-pressed'), 'false');
  assert.equal(reset.hidden, true);
  assert.deepEqual(
    { ...requests.at(-1) },
    {
      action: 'listPipeline',
      q: '',
      status: 'all',
      employmentType: 'all',
      limit: 25,
    },
  );
});

test('pipeline keeps the newest search results and reports a retryable failure', async () => {
  const { context, nodes, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  const requests = [];
  chrome.runtime.sendMessage = (message) =>
    new Promise((resolve) => requests.push({ message, resolve }));
  nodes.get('pipelineSearchInput').value = 'old';
  const older = vm.runInContext('loadSyncedPipeline()', context);
  nodes.get('pipelineSearchInput').value = 'new';
  const newer = vm.runInContext('loadSyncedPipeline()', context);
  requests[1].resolve({ ok: true, items: [{ title: 'Newest role' }] });
  await newer;
  requests[0].resolve({ ok: true, items: [{ title: 'Stale role' }] });
  await older;
  const list = nodes.get('pipelineList');
  assert.equal(list.children[0].children[0].children[0].textContent, 'Newest role');
  assert.equal(list.children[0].children[0].disabled, true, 'missing links are not clickable');
  assert.equal(list.attributes['aria-busy'], 'false');
  const failed = vm.runInContext('loadSyncedPipeline()', context);
  requests[2].resolve({ ok: false, error: 'Connection expired.' });
  await failed;
  assert.match(list.children[0].textContent, /Connection expired.*Refresh/);
  assert.equal(nodes.get('pipelineCountBadge').textContent, '—');
  assert.equal(list.attributes['aria-busy'], 'false');
});

test('rechecks fit when a posting expands and ignores the older fit response', async () => {
  const { context, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  const fit = [];
  let catalogReads = 0;
  chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'catalogMatch') {
      catalogReads += 1;
      return { ok: true, matched: false };
    }
    if (message.action === 'jobFit') {
      return new Promise((resolve) => fit.push({ description: message.job.description, resolve }));
    }
    return { ok: true };
  };
  vm.runInContext(
    `state.settings.connected = true;
    state.job = { url: 'https://jobs.test/a', title: 'Engineer', company: 'Acme', description: 'Go' };`,
    context,
  );
  await vm.runInContext('loadCatalogMatch(state.job)', context);
  await vm.runInContext(
    `state.job = { ...state.job, description: 'Go, Java and SQL' };
    loadCatalogMatch(state.job);`,
    context,
  );
  assert.equal(catalogReads, 1);
  assert.deepEqual(
    fit.map(({ description }) => description),
    ['Go', 'Go, Java and SQL'],
  );

  fit[1].resolve({ ok: true, score: 55 });
  fit[0].resolve({ ok: true, score: 90 });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('state.jobFit.score', context), 55);
});

test('notes ignore late responses from another job or before an edit', async () => {
  const { context, nodes, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  const requests = [];
  chrome.runtime.sendMessage = (message) =>
    new Promise((resolve) => requests.push({ message, resolve }));
  vm.runInContext("state.job = { url: 'https://jobs.test/a' }", context);
  const older = vm.runInContext('loadJobNotesTags(state.job)', context);
  vm.runInContext("state.job = { url: 'https://jobs.test/b' }", context);
  const newer = vm.runInContext('loadJobNotesTags(state.job)', context);
  requests[1].resolve({ ok: true, notes: 'B notes' });
  await newer;
  requests[0].resolve({ ok: true, notes: 'A notes' });
  await older;
  assert.equal(nodes.get('candidateNotes').value, 'B notes');
  const refresh = vm.runInContext('loadJobNotesTags(state.job)', context);
  vm.runInContext('notesEditRevision += 1', context);
  nodes.get('candidateNotes').value = 'New typing';
  requests[2].resolve({ ok: true, notes: 'Old saved notes' });
  await refresh;
  assert.equal(nodes.get('candidateNotes').value, 'New typing');
});

test('editing a second job does not cancel the first job notes save on popup close', async () => {
  const { context, nodes, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  const timers = new Map();
  let id = 0;
  context.setTimeout = (fn) => {
    timers.set(++id, fn);
    return id;
  };
  context.clearTimeout = (key) => timers.delete(key);
  const saves = [];
  chrome.runtime.sendMessage = async (message) => {
    saves.push(message);
    return { ok: true };
  };
  vm.runInContext(
    "state.job = { url: 'https://jobs.test/a' }; state.application = { id: 'app-a' }",
    context,
  );
  nodes.get('candidateNotes').value = 'A draft';
  vm.runInContext('queueSaveNotesTags()', context);
  vm.runInContext(
    "state.job = { url: 'https://jobs.test/b' }; state.application = { id: 'app-b' }",
    context,
  );
  nodes.get('candidateNotes').value = 'B draft';
  vm.runInContext('queueSaveNotesTags()', context);
  assert.equal(timers.size, 2);
  vm.runInContext('flushPendingNotesSaves()', context);
  assert.equal(timers.size, 0);
  assert.deepEqual(
    saves.map(({ key, notes, applicationId }) => ({ key, notes, applicationId })),
    [
      { key: 'https://jobs.test/a', notes: 'A draft', applicationId: 'app-a' },
      { key: 'https://jobs.test/b', notes: 'B draft', applicationId: 'app-b' },
    ],
  );
});

test('switching tabs closes job corrections so they cannot rename the next job', async () => {
  const { context, nodes, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  vm.runInContext(
    "render({ job: { url: 'https://jobs.test/a', title: 'Role A', company: 'Acme' }, status: { status: 'untracked' } })",
    context,
  );
  nodes.get('editJob').click();
  assert.equal(vm.runInContext('state.editorOpen', context), true);
  chrome.runtime.sendMessage = async (message) =>
    message.action === 'inspect'
      ? {
          ok: true,
          job: { url: 'https://jobs.test/b', title: 'Role B', company: 'Globex' },
          status: { status: 'untracked' },
        }
      : { ok: true };
  vm.runInContext('refreshForActiveTab()', context);
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  assert.equal(vm.runInContext('state.job.url', context), 'https://jobs.test/b');
  assert.equal(vm.runInContext('state.editorOpen', context), false);
  nodes.get('applyEdits').click();
  assert.equal(vm.runInContext('state.job.company', context), 'Globex');
  nodes.get('editJob').click();
  assert.equal(nodes.get('editCompany').value, 'Globex');
});

test('side panel opens directly in the click gesture after caching its window', async () => {
  const opened = [];
  const source = await readFile(popupScriptUrl, 'utf8');
  const { nodes } = popupRuntime(source, {
    windows: { getCurrent: async () => ({ id: 42 }) },
    sidePanel: {
      open: (options) => {
        opened.push(options);
        return Promise.resolve();
      },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  nodes.get('dockSidePanel').click();
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [{ windowId: 42 }]);
});

test('Run now prevents paused and overlapping runner commands', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  const commands = [];
  let finish;
  chrome.runtime.sendMessage = (message) => {
    commands.push(message.action);
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  vm.runInContext('renderAiApply({enabled:false, connected:true, status:{enabled:true}})', context);
  nodes.get('aiApplyRunNowBtn').click();
  assert.deepEqual(commands, []);
  vm.runInContext('renderAiApply({enabled:true, connected:true, status:{enabled:false}})', context);
  nodes.get('aiApplyRunNowBtn').click();
  assert.deepEqual(commands, []);
  vm.runInContext('renderAiApply({enabled:true, connected:true, status:{enabled:true}})', context);
  nodes.get('aiApplyRunNowBtn').click();
  nodes.get('aiApplyRunNowBtn').click();
  nodes.get('aiApplyToggle').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(commands, ['aiApply:runNow']);
  assert.equal(nodes.get('aiApplyRunNowBtn').disabled, true);
  finish({ ok: true, enabled: true, connected: true, status: { enabled: true } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nodes.get('aiApplyRunNowBtn').disabled, false);
});

test('first-time enable hands off to a persistent setup tab without granting or enabling', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  const opened = [];
  chrome.runtime.getURL = (path) => `chrome-extension://test/${path}`;
  chrome.tabs.create = async (options) => {
    opened.push(options.url);
  };
  chrome.permissions.request = () => {
    throw new Error('popup must not request permission');
  };
  chrome.runtime.sendMessage = () => {
    throw new Error('popup must not enable the runner');
  };
  vm.runInContext('renderAiApply({enabled:false, permission:false, connected:true})', context);
  nodes.get('aiApplyToggle').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, ['chrome-extension://test/popup.html?setup=ai-apply']);
  assert.equal(nodes.get('aiApplyToggle').getAttribute('aria-checked'), 'false');
  assert.match(nodes.get('status').textContent, /setup tab/);
});

test('setup opens Apply before page inspection can fail', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, chrome } = popupRuntime(
    source,
    {},
    'chrome-extension://test/popup.html?setup=ai-apply',
  );
  assert.equal(vm.runInContext('state.activeTab', context), 'apply');
  chrome.runtime.sendMessage = async () => {
    throw new Error('Cannot inspect extension page');
  };
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(vm.runInContext('state.activeTab', context), 'apply');
});

test('shows Upgrade to Pro when AI Apply is locked for non-Pro accounts', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  vm.runInContext(
    'renderAiApply({enabled:false, connected:true, pauseReason:"pro", status:{enabled:false, entitled:false, queued:2, needsUser:0, mode:"manual"}})',
    context,
  );
  assert.equal(nodes.get('aiApplyToggle').textContent, 'Upgrade to Pro');
  assert.equal(nodes.get('aiApplyToggle').getAttribute('aria-checked'), 'false');
  assert.equal(nodes.get('aiApplyRunNowBtn').disabled, true);
  assert.equal(nodes.get('aiApplyState').textContent, 'AI Apply requires LinearBits Pro.');
});

test('tab refresh disarms the previous job before inspection finishes', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  vm.runInContext(
    `
    state.job = { title: 'Old role', company: 'Old company', url: 'https://example.com/old' };
    syncControls();
    send = () => new Promise(() => {});
    refreshForActiveTab();
  `,
    context,
  );
  assert.equal(nodes.get('save').disabled, true);
  assert.equal(nodes.get('applied').disabled, true);
  assert.equal(nodes.get('fill').disabled, true);
  assert.equal(nodes.get('role').textContent, 'Scanning this tab…');
});

test('resume selection ignores a late response and labels the active variant', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  await vm.runInContext(
    `
    (async () => {
      let finishOld;
      send = () => new Promise(resolve => { finishOld = resolve; });
      const old = loadResumes();
      send = async () => ({ activeResumeId: 'new', activeResumeVariantId: 'v1', items: [
        { id: 'new', title: 'Main', isActive: true, variants: [{ id: 'v1', title: 'Platform engineer' }] }
      ] });
      await loadResumes();
      finishOld({ activeResumeId: 'old', items: [{ id: 'old', title: 'Old' }] });
      await old;
    })()
  `,
    context,
  );
  assert.equal(nodes.get('resumeSummary').textContent, 'Platform engineer');
  assert.equal(nodes.get('resumeSelect').children.length, 2);
  assert.equal(nodes.get('resumeSelect').children[0].textContent, 'Main');
  assert.equal(nodes.get('resumeSelect').children[1].selected, true);
});

test('editing a selected variant opens its owning resume in the app', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const opened = [];
  const { nodes } = popupRuntime(source, {
    tabs: {
      async create(tab) {
        opened.push(tab.url);
      },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  nodes.get('resumeSelect').value = 'resume-one::variant-two';
  nodes.get('tailorResumeBtn').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened.at(-1), 'https://linearbits.com/jobs/resumes?view=editor&resume=resume-one');
});

test('posting credibility follows the newest job and keeps database failures explicit', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  await vm.runInContext(
    `(async () => {
    const first = { title: 'Engineer', company: 'First', url: 'https://linkedin.com/jobs/view/1' };
    const second = { title: 'Engineer', company: 'Second', url: 'https://linkedin.com/jobs/view/2' };
    let finishFirst;
    state.settings.connected = true;
    state.job = first;
    send = () => new Promise(resolve => { finishFirst = resolve; });
    const pending = loadCatalogMatch(first, { force: true });
    state.job = second;
    send = async () => ({ unavailable: true });
    await loadCatalogMatch(second, { force: true });
    finishFirst({ matched: true, confidence: 'exact', job: { origin: 'public_catalog', source: 'greenhouse', status: 'active', lastSeenAt: new Date().toISOString() }, company: { name: 'First', openRoles: 20 } });
    await pending;
  })()`,
    context,
  );
  assert.match(nodes.get('postingHealthBadge').textContent, /Unverified/);
  const titles = nodes.get('postingHealthFlags').children.map((row) => row.children[0].textContent);
  assert.ok(titles.includes('Database check unavailable'));
  assert.ok(!titles.some((title) => title.includes('First')));
});

test('loadLearnFlags bounds /api/config/site requests with AbortController and cleans up its timeout', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));

  const cleared = [];
  const abortEvents = [];
  const pendingTimers = new Map();
  await vm.runInContext(
    `(async () => {
      let timerId = 0;
      globalThis.AbortController = AbortController;
      globalThis.setTimeout = (fn) => {
        const id = ++timerId;
        pendingTimers.set(id, fn);
        return id;
      };
      globalThis.clearTimeout = (id) => {
        clearedIds.push(id);
        pendingTimers.delete(id);
      };
      globalThis.fetch = (_url, init) => {
        init?.signal?.addEventListener?.('abort', () => abortEvents.push('fast'));
        return Promise.resolve({
          ok: true,
          json: async () => ({ featureFlags: { tech: true } }),
        });
      };
      await loadLearnFlags();
      if (pendingTimers.size !== 0) throw new Error('timeout leaked after fast response');

      // Now verify a stalled request is aborted when its timer fires.
      learnFlags = null;
      await storageSet({ [LEARN_FLAGS_KEY]: null });
      globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          abortEvents.push('hang');
          reject(new Error('aborted'));
        });
      });
      globalThis.__stalledLearnFlags = loadLearnFlags().catch(() => 'timed-out');
    })()`,
    Object.assign(context, {
      AbortController,
      clearedIds: cleared,
      abortEvents,
      pendingTimers,
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  const firstTimer = [...pendingTimers.values()][0];
  assert.equal(typeof firstTimer, 'function');
  firstTimer();
  const outcome = await vm.runInContext('__stalledLearnFlags', context);
  assert.equal(outcome, 'timed-out');
  assert.ok(cleared.length >= 2);
  assert.deepEqual(abortEvents, ['hang']);
});

test('popup renders Lead Organizer, Fast-Track Playbook, LinkedIn person lead clipper, and synced follow-ups', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));

  const sentActions = [];
  chrome.runtime.sendMessage = async (message) => {
    sentActions.push(message);
    if (message.action === 'getFastTrackPlaybook') {
      return {
        ok: true,
        playbook: {
          title: 'Staff Go Engineer',
          company: 'Stripe',
          speedScore: 84,
          speedLabel: 'Fast-moving track',
          speedReasons: ['Contract roles respond 2x faster to direct outreach.'],
          peopleSearchLinks: [
            {
              id: 'hm',
              label: 'Hiring managers',
              url: 'https://www.linkedin.com/search/results/people/?keywords=Stripe',
            },
          ],
          warmContacts: [
            {
              fullName: 'Alex Kim',
              role: 'Staff Engineer',
              linkedinUrl: 'https://www.linkedin.com/in/alexkim',
            },
          ],
          scripts: [
            {
              id: 'hiring_manager',
              label: 'Hiring manager',
              body: 'Hi Alex, just applied to Stripe!',
            },
          ],
        },
      };
    }
    if (message.action === 'getFollowUpQueue') {
      return {
        ok: true,
        items: [
          {
            targetType: 'application',
            applicationId: 'app-1',
            jobTitle: 'Staff Go Engineer',
            company: 'Stripe',
            reason: 'Fast-track 3d follow-up',
            dueAt: new Date(Date.now() - 86_400_000).toISOString(),
            suggestedBody: 'Checking in on Staff Go Engineer',
          },
        ],
      };
    }
    return { ok: true };
  };

  vm.runInContext(
    `state.settings.connected = true;
     render({
       job: { title: 'Staff Go Engineer', company: 'Stripe', url: 'https://stripe.com/jobs/1', contractType: 'w2', insights: { normalizedEmploymentType: 'contract', contractType: 'w2' } },
       status: { status: 'saved', application: { id: 'app-1', priority: 'high', employmentType: 'contract', contractType: 'w2', leadSource: 'recruiter_inbound' } }
     });`,
    context,
  );
  assert.equal(nodes.get('leadOrganizerCard').hidden, false);
  assert.equal(nodes.get('leadPrioritySelect').value, 'high');
  assert.equal(nodes.get('leadContractTypeSelect').value, 'w2');
  assert.equal(nodes.get('leadOrgSummary').textContent, 'P1 · Contract · W2');

  await vm.runInContext(`loadFastTrackPlaybook(state.job, { force: true })`, context);
  assert.match(nodes.get('fastTrackSpeedBadge').textContent, /84/);
  assert.equal(nodes.get('fastTrackLinks').children.length, 1);
  assert.equal(nodes.get('fastTrackWarmList').children.length, 1);
  assert.equal(nodes.get('fastTrackScriptBody').value, 'Hi Alex, just applied to Stripe!');

  vm.runInContext(
    `renderPersonLead({ fullName: 'Jordan Lee', role: 'Technical Recruiter', companyName: 'Stripe', relationship: 'recruiter', linkedinUrl: 'https://www.linkedin.com/in/jordanlee', source: 'linkedin' })`,
    context,
  );
  assert.equal(nodes.get('personLeadCard').hidden, false);
  assert.equal(nodes.get('personLeadName').value, 'Jordan Lee');

  await vm.runInContext(`renderToday()`, context);
  assert.equal(nodes.get('dueFollowUps').hidden, false);
  assert.equal(nodes.get('dueFollowUpsList').children.length, 1);
  assert.equal(nodes.get('trackTabBadge').textContent, '1');
});

test('follow-up controls route actions through the background and only report confirmed changes', async () => {
  const { context, nodes, chrome } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  await settle();
  const requests = [];
  let failure = true;
  let offline = false;
  const features = createBackgroundFeatures({
    apiRequest: async (path, { body }) => {
      assert.equal(path, '/follow-ups/act');
      requests.push(body);
      if (failure) throw new Error('Reconnect to update reminders.');
      return { ok: true, polished: false };
    },
  });
  chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'getFollowUpQueue') {
      return offline
        ? { ok: true, offline: true, items: [] }
        : {
            ok: true,
            items: [
              {
                targetType: 'contact',
                contactId: 'person-1',
                company: 'Example',
                jobTitle: 'Engineer',
                suggestedSubject: 'Following up',
                suggestedBody: 'Hello',
              },
            ],
          };
    }
    if (message.action === 'actFollowUp') return features.actFollowUp(message);
    return { ok: true };
  };
  await vm.runInContext('state.settings.connected = true; renderToday()', context);
  const list = nodes.get('dueFollowUpsList');
  const actions = () => list.children[0].children[1].children;
  const button = (name) => actions().find((entry) => entry.textContent === name);
  button('Done').click();
  assert.ok(button('+3d').disabled);
  await settle();
  assert.equal(nodes.get('status').textContent, 'Reconnect to update reminders.');
  assert.equal(button('Done').disabled, false);
  failure = false;
  button('Polish').click();
  await settle();
  button('+3d').click();
  await settle();
  assert.equal(nodes.get('status').textContent, 'Snoozed 3 days.');
  button('Done').click();
  await settle();
  assert.equal(nodes.get('status').textContent, 'Follow-up marked done.');
  assert.deepEqual(
    requests.map(({ action }) => action),
    ['done', 'polish_ai', 'snooze', 'done'],
  );
  assert.equal(requests[1].body, 'Hello');
  assert.equal(requests[2].contactId, 'person-1');
  assert.equal(requests[2].snoozeDays, 3);
  offline = true;
  await vm.runInContext('renderToday()', context);
  assert.equal(nodes.get('dueFollowUps').hidden, false);
  assert.match(list.children[0].children[0].textContent, /unavailable/);
  offline = false;
  list.children[0].children[1].click();
  await settle();
  assert.ok(button('Done'));
});

test('a connection without apply:run explains how to re-pair instead of turning AI Apply on', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const sent = [];
  const runtime = popupRuntime(source);
  const original = runtime.chrome.runtime.sendMessage;
  runtime.chrome.runtime.sendMessage = async (message) => {
    sent.push(message.action);
    return original(message);
  };
  await new Promise((resolve) => setImmediate(resolve));
  vm.runInContext(
    'renderAiApply({enabled:false, connected:true, permission:true, pauseReason:"scope", status:null})',
    runtime.context,
  );
  const scopeMessage =
    "This browser's Linear Job connection doesn't allow AI Apply. Re-pair from Linear Job → AI Apply → Setup.";
  assert.equal(runtime.nodes.get('aiApplyState').textContent, scopeMessage);
  assert.equal(runtime.nodes.get('aiApplyState').className, 'ai-apply-state warn');
  sent.length = 0;
  runtime.nodes.get('aiApplyToggle').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, []);
  assert.equal(runtime.nodes.get('status').textContent, scopeMessage);
});

test('inbox verification links open only over HTTPS and never for an unverified sender', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const runtime = popupRuntime(source);
  const original = runtime.chrome.runtime.sendMessage;
  runtime.chrome.runtime.sendMessage = async (message) =>
    message.action === 'getInboxSummary'
      ? {
          ok: true,
          address: 'sam@apply.example',
          unreadCount: 3,
          items: [
            {
              subject: 'Verified',
              code: '111111',
              verificationLink: 'https://ats.example/verify',
              senderVerified: true,
            },
            { subject: 'Plain http', verificationLink: 'http://ats.example/verify' },
            {
              subject: 'Lookalike',
              code: '222222',
              verificationLink: 'https://evil.example/verify',
              senderVerified: false,
            },
            {
              subject: 'Unknown sender',
              code: '333333',
              verificationLink: 'https://ats.example/verify',
            },
          ],
        }
      : original(message);
  await new Promise((resolve) => setImmediate(resolve));
  await vm.runInContext('loadInboxSummary()', runtime.context);
  const rows = runtime.nodes.get('inboxItemsList').children;
  const actions = (row) => row.children[1].children.map((child) => child.textContent);
  assert.deepEqual(actions(rows[0]), ['111111', 'Copy OTP', 'Verify']);
  assert.deepEqual(actions(rows[1]), []);
  assert.deepEqual(actions(rows[2]), [
    'Unverified sender — check before using',
    '222222',
    'Copy OTP',
  ]);
  // A missing verdict is not a verified sender: code only.
  assert.deepEqual(actions(rows[3]), [
    'Unverified sender — check before using',
    '333333',
    'Copy OTP',
  ]);
});

test('Disconnect and erase local data states what will be lost and erases only on a second click', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const sent = [];
  let busy = true;
  const runtime = popupRuntime(source);
  const original = runtime.chrome.runtime.sendMessage;
  runtime.chrome.runtime.sendMessage = async (message) => {
    sent.push(message.action);
    if (message.action === 'localDataSummary') {
      return { ok: true, queued: 3, archivedAccounts: 1, aiApplyBusy: busy };
    }
    if (message.action === 'eraseLocalData') {
      return {
        ok: true,
        queued: 3,
        settings: {
          apiBase: 'https://linearbits.com',
          appBase: 'https://linearbits.com/jobs',
          connected: false,
        },
      };
    }
    return original(message);
  };
  await new Promise((resolve) => setImmediate(resolve));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const button = runtime.nodes.get('eraseLocalData');

  button.click();
  await settle();
  assert.match(runtime.nodes.get('status').textContent, /Pause AI Apply/);
  assert.equal(sent.includes('eraseLocalData'), false);

  busy = false;
  button.click();
  await settle();
  assert.match(
    runtime.nodes.get('status').textContent,
    /^3 queued updates not yet synced will be lost\./,
  );
  assert.equal(button.textContent, 'Click again to erase');
  assert.equal(sent.includes('eraseLocalData'), false);

  button.click();
  await settle();
  assert.equal(sent.filter((action) => action === 'eraseLocalData').length, 1);
  assert.equal(button.textContent, 'Disconnect and erase local data');
  assert.match(runtime.nodes.get('status').textContent, /erased local Linear Job data/);
});

test('Today uses the server daily plan counts when Linear Jobs answers (R13)', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const runtime = popupRuntime(source);
  const original = runtime.chrome.runtime.sendMessage;
  runtime.chrome.runtime.sendMessage = async (message) =>
    message.action === 'getTodayCounts'
      ? {
          ok: true,
          source: 'server',
          weeklyGoal: 8,
          appliedThisWeek: 6,
          appliedToday: 2,
          streak: 5,
        }
      : original(message);
  await new Promise((resolve) => setImmediate(resolve));
  const now = new Date(2030, 0, 9, 12);
  runtime.storageValues.linearJobActivityV1 = [
    { at: new Date(2030, 0, 9, 10).toISOString(), status: 'applied', key: 'a' },
  ];
  await vm.runInContext(`renderToday(new Date(${now.getTime()}))`, runtime.context);
  assert.equal(runtime.nodes.get('goalRingValue').textContent, '6');
  assert.equal(runtime.nodes.get('goalHeadline').textContent, '6 of 8 applications this week');
  assert.match(runtime.nodes.get('goalSubline').textContent, /2 today/);
  assert.equal(runtime.nodes.get('streakValue').textContent, '5');
});

test('a revoked connection shows Reconnect, and an outdated build shows Update Job Companion (X9, X11)', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const runtime = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  vm.runInContext(
    'state.settings = { connected: true, needsReconnect: true, reconnectReason: "connection_revoked" }; updateConnectionIndicator();',
    runtime.context,
  );
  assert.equal(runtime.nodes.get('reconnectBanner').hidden, false);
  assert.equal(runtime.nodes.get('connectionBadgeText').textContent, 'Reconnect');
  assert.match(runtime.nodes.get('reconnectText').textContent, /revoked/i);
  vm.runInContext(
    'state.settings = { connected: true }; updateConnectionIndicator();',
    runtime.context,
  );
  assert.equal(runtime.nodes.get('reconnectBanner').hidden, true);
  assert.equal(runtime.nodes.get('connectionBadgeText').textContent, 'Paired');

  vm.runInContext(
    'renderAiApply({enabled:false, connected:true, permission:true, pauseReason:"update", requiredVersion:"0.9.4", status:null})',
    runtime.context,
  );
  assert.match(
    runtime.nodes.get('aiApplyState').textContent,
    /^Update Job Companion to 0\.9\.4 or later/,
  );
});

test('a stage change sends only the lead fields the user changed, never the UI defaults (Phase 1 review #3)', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await new Promise((resolve) => setImmediate(resolve));
  const sent = [];
  chrome.runtime.sendMessage = async (message) => {
    sent.push(message);
    return { ok: true, status: { status: message.status || 'saved' } };
  };
  vm.runInContext(
    `state.settings.connected = true;
     state.settings.apiBase = 'https://linearbits.com';
     render({
       job: { title: 'Staff Go Engineer', company: 'Stripe', url: 'https://stripe.com/jobs/1', description: 'Contract role' },
       status: { status: 'saved', application: { id: 'app-1', nextFollowUpAt: '2030-01-09T17:30:00.000Z' } }
     });`,
    context,
  );
  assert.equal(nodes.get('leadPrioritySelect').value, 'medium', 'a UI default, not a server value');
  const changeStage = async (status) => {
    nodes.get('statusSelect').value = status;
    nodes.get('statusSelect').dispatch('change');
    for (
      let i = 0;
      i < 20 && !sent.some((m) => m.action === 'setStatus' && m.status === status);
      i += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    return sent.find((m) => m.action === 'setStatus' && m.status === status);
  };
  const untouched = await changeStage('interview');
  for (const field of [
    'priority',
    'leadSource',
    'employmentType',
    'contractType',
    'nextFollowUpAt',
    'nextAction',
  ]) {
    assert.equal(field in untouched, false, field);
  }
  nodes.get('leadPrioritySelect').value = 'high';
  vm.runInContext('state.currentStatus = "interview"', context);
  const edited = await changeStage('offer');
  assert.equal(edited.priority, 'high');
  assert.equal('leadSource' in edited, false);
});

test('proof screenshots are opt-in: the switch asks Chrome for all sites from the click and stays off when declined', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const runtime = popupRuntime(source);
  const sent = [];
  const requested = [];
  let grant = false;
  let proofState = {
    enabled: false,
    connected: true,
    permission: true,
    proofScreenshots: false,
    proofPermission: false,
  };
  const original = runtime.chrome.runtime.sendMessage;
  runtime.chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'aiApply:getState') return { ok: true, ...proofState };
    if (message.action === 'aiApply:setProofScreenshots') {
      sent.push(message.enabled);
      proofState = { ...proofState, proofScreenshots: message.enabled, proofPermission: grant };
      return { ok: true, ...proofState };
    }
    return original(message);
  };
  runtime.chrome.permissions.request = async (request) => {
    requested.push([...request.origins]);
    return grant;
  };
  await new Promise((resolve) => setImmediate(resolve));
  await vm.runInContext('refreshAiApply()', runtime.context);
  const toggle = runtime.nodes.get('aiApplyProofToggle');
  assert.equal(toggle.getAttribute('aria-checked'), 'false', 'off by default');

  toggle.click();
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requested, [['<all_urls>']]);
  assert.deepEqual(sent, [], 'declined: nothing turned on');
  assert.equal(toggle.getAttribute('aria-checked'), 'false');

  grant = true;
  toggle.click();
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [true]);
  assert.equal(toggle.getAttribute('aria-checked'), 'true');

  // Access to all sites revoked in Chrome: the next popup open turns the switch off.
  proofState = { ...proofState, proofScreenshots: true, proofPermission: false };
  grant = false;
  await vm.runInContext('refreshAiApply()', runtime.context);
  assert.deepEqual(sent, [true, false]);
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
});
