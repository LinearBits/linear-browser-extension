import assert from 'node:assert/strict';
import http from 'node:http';

// Real-Chrome fixtures for the shared field engine: a Workday step without a
// <form>, Greenhouse embedded in a cross-origin iframe, and a Lever apply page.
// They call the service worker's own probe and fill, so they need no pairing.

const VAULT = {
  fullName: 'Sam Rivera',
  email: 'sam@example.com',
  phone: '+1 555 0100',
  linkedinUrl: 'https://www.linkedin.com/in/sam-rivera',
  workHistory: [
    { company: 'Globex', title: 'Staff Engineer', startDate: '2021-03', current: true },
  ],
  education: [{ school: 'State University', degree: "Bachelor's Degree", endDate: '2018-05' }],
};

const page = (title, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const field = (id, label, attrs = '') =>
  `<div data-automation-id="formField-${id}"><label for="${id}">${label}</label><input id="${id}" type="text" ${attrs}></div>`;

const WORKDAY = page(
  'Platform Engineer - Apply',
  `<header><input id="site-search" type="text" placeholder="Search for jobs"></header>
  <div data-automation-id="applyFlowPage">
    <h2>My Information</h2>
    ${field('wd-fn', 'First Name*', 'data-automation-id="legalNameSection_firstName"')}
    ${field('wd-ln', 'Last Name*', 'data-automation-id="legalNameSection_lastName"')}
    ${field('wd-mail', 'Email Address*', 'data-automation-id="email"')}
    ${field('wd-phone', 'Phone Number*', 'data-automation-id="phone-number"')}
    <div data-automation-id="educationSection" role="group" aria-labelledby="edu-h">
      <h3 id="edu-h">Education</h3>
      <button type="button" id="edu-add" data-automation-id="Add">Add</button>
    </div>
    <button type="button" data-automation-id="bottom-navigation-next-button">Save and Continue</button>
  </div>
  <script>
    window.addClicks = 0;
    document.getElementById('edu-add').addEventListener('click', () => {
      window.addClicks += 1;
      document.getElementById('edu-add').insertAdjacentHTML('beforebegin',
        '<div data-automation-id="formField-schoolName"><label for="school-1">School or University</label><input id="school-1"></div>' +
        '<div data-automation-id="formField-degree"><label for="degree-1">Degree</label><input id="degree-1"></div>' +
        '<div data-automation-id="formField-lastYearAttended"><label>To (Actual or Expected)</label>' +
        '<input id="year-1" data-automation-id="dateSectionYear-input" aria-label="Year"></div>');
    });
  </script>`,
);

const GREENHOUSE_EMBED = page(
  'Job Application for Platform Engineer at Acme',
  `<form id="application_form" action="/embed/job_app" method="post">
    <h2>Apply for this job</h2>
    <div class="field"><label for="first_name">First Name *</label><input id="first_name" name="job_application[first_name]" type="text"></div>
    <div class="field"><label for="last_name">Last Name *</label><input id="last_name" name="job_application[last_name]" type="text"></div>
    <div class="field"><label for="email">Email *</label><input id="email" name="job_application[email]" type="text"></div>
    <div class="field"><label for="phone">Phone</label><input id="phone" name="job_application[phone]" type="text"></div>
    <div class="field"><label for="resume">Resume/CV *</label><input id="resume" name="job_application[resume]" type="file"></div>
    <div class="field"><label for="question_1">Why do you want to join Acme? *</label><textarea id="question_1" name="job_application[answers_attributes][0][text_value]" required></textarea></div>
    <div class="field"><label for="gender">Gender</label><select id="gender" name="job_application[gender]"><option value="">Please select</option><option>Female</option><option>Male</option><option>Decline to self-identify</option></select></div>
    <button type="submit">Submit Application</button>
  </form>`,
);

const LEVER = page(
  'Acme - Platform Engineer',
  `<form id="application-form" action="/fe/lever/apply" method="POST" enctype="multipart/form-data">
    <h4>Submit your application</h4>
    <ul>
      <li class="application-question"><label><div class="application-label">Resume/CV ✱</div><div class="application-field"><input type="file" name="resume" id="resume-upload-input"></div></label></li>
      <li class="application-question"><label><div class="application-label">Full name ✱</div><div class="application-field"><input type="text" name="name" required></div></label></li>
      <li class="application-question"><label><div class="application-label">Email ✱</div><div class="application-field"><input type="email" name="email" required></div></label></li>
      <li class="application-question"><label><div class="application-label">Phone</div><div class="application-field"><input type="text" name="phone"></div></label></li>
      <li class="application-question"><label><div class="application-label">Current company</div><div class="application-field"><input type="text" name="org"></div></label></li>
      <li class="application-question"><label><div class="application-label">LinkedIn URL</div><div class="application-field"><input type="text" name="urls[LinkedIn]"></div></label></li>
    </ul>
    <h4>Additional information</h4>
    <textarea name="comments" placeholder="Add a cover letter or anything else you want to share."></textarea>
    <div class="eeo-section">
      <h4>U.S. Equal Employment Opportunity information</h4>
      <label>Gender<select name="eeo[gender]"><option value="">Select ...</option><option>Female</option><option>Male</option></select></label>
      <label>Race<select name="eeo[race]"><option value="">Select ...</option><option>Asian</option><option>White</option></select></label>
      <label>Veteran status<select name="eeo[veteran]"><option value="">Select ...</option><option>I am a veteran</option><option>I am not a veteran</option></select></label>
    </div>
    <button type="submit" class="template-btn-submit">Submit application</button>
  </form>`,
);

const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
const html = (res, body) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
};

export async function startFieldEngineSite() {
  const embed = await listen((req, res) => {
    if (String(req.url).startsWith('/embed/job_app')) return html(res, GREENHOUSE_EMBED);
    res.writeHead(404);
    res.end();
  });
  const embedBase = `http://127.0.0.1:${embed.address().port}`;
  const site = await listen((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/fe/workday/job/apply') return html(res, WORKDAY);
    if (pathname === '/fe/lever/apply') return html(res, LEVER);
    if (pathname === '/fe/careers/platform-engineer') {
      return html(
        res,
        page(
          'Careers at Acme',
          `<h1>Careers at Acme</h1><p>Join us.</p>
          <iframe id="grnhse_iframe" src="${embedBase}/embed/job_app?for=acme&token=42" style="width:100%;height:900px;border:0"></iframe>`,
        ),
      );
    }
    res.writeHead(404);
    res.end();
  });
  const baseUrl = `http://127.0.0.1:${site.address().port}`;
  return {
    baseUrl,
    embedBase,
    close: () => Promise.all([site, embed].map((server) => new Promise((r) => server.close(r)))),
  };
}

async function openTab(cdp, url, ready) {
  const { targetId } = await cdp.send('Target.createTarget', { url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Target.activateTarget', { targetId });
  const started = Date.now();
  while (!(await cdp.evalInSession(sessionId, ready).catch(() => false))) {
    if (Date.now() - started > 15_000) throw new Error(`Timed out loading ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return { targetId, sessionId };
}

async function workerContext(cdp, extensionId) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const worker = targetInfos.find(
    (target) =>
      target.type === 'service_worker' &&
      target.url === `chrome-extension://${extensionId}/background.bundle.js`,
  );
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId: worker.targetId,
    flatten: true,
  });
  let contextId;
  cdp.on('Runtime.executionContextCreated', (params, from) => {
    if (from === sessionId) contextId = params.context.id;
  });
  await cdp.send('Runtime.enable', {}, sessionId);
  // The worker is a target before its script has run, so wait for what the script defines.
  const ready = async () => {
    if (contextId === undefined) return false;
    const { result } = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `Boolean(globalThis.chrome?.tabs) && typeof executeWithDeps === 'function' && typeof fillFormFromVault === 'function'`,
        contextId,
        returnByValue: true,
      },
      sessionId,
    );
    return result?.value === true;
  };
  const started = Date.now();
  while (!(await ready().catch(() => false))) {
    if (Date.now() - started > 15_000) throw new Error('The extension worker did not start');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return async (body) => {
    const res = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(async () => { ${body} })()`,
        contextId,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  };
}

export async function runFieldEngineE2E({ cdp, extensionId, site }) {
  const sw = await workerContext(cdp, extensionId);
  const tabIdFor = (url) =>
    `const tab = (await chrome.tabs.query({})).find((item) => item.url === ${JSON.stringify(url)});
     if (!tab) throw new Error('tab not found');`;
  const vault = JSON.stringify(VAULT);

  console.log('   a. Workday step without a <form>...');
  const workdayUrl = `${site.baseUrl}/fe/workday/job/apply`;
  const workday = await openTab(cdp, workdayUrl, `document.readyState === 'complete'`);
  const workdayRun = await sw(`${tabIdFor(workdayUrl)}
    const frameIds = await probeApplicationFrames(tab.id);
    const [preview] = await executeWithDeps({ target: { tabId: tab.id, frameIds },
      func: fillFormFromVault, args: [{ ...${vault}, dryRun: true, returnPreview: true }] });
    const [fill] = await executeWithDeps({ target: { tabId: tab.id, frameIds },
      func: fillFormFromVault, args: [{ ...${vault}, returnPreview: true }] });
    return { frameIds, preview: preview.result, fill: fill.result };`);
  assert.deepEqual(workdayRun.frameIds, [0]);
  assert.ok(workdayRun.preview.preview.some((item) => item.key === 'section:add:education'));
  const workdayPage = await cdp.evalInSession(
    workday.sessionId,
    `({ fn: document.getElementById('wd-fn').value, ln: document.getElementById('wd-ln').value,
        mail: document.getElementById('wd-mail').value, search: document.getElementById('site-search').value,
        school: document.getElementById('school-1')?.value, year: document.getElementById('year-1')?.value,
        clicks: window.addClicks })`,
  );
  assert.deepEqual(workdayPage, {
    fn: 'Sam',
    ln: 'Rivera',
    mail: VAULT.email,
    search: '',
    school: 'State University',
    year: '2018',
    clicks: 1,
  });
  assert.ok(workdayRun.fill.count >= 6);
  await cdp.send('Target.closeTarget', { targetId: workday.targetId });

  console.log('   b. Greenhouse embedded in a cross-origin iframe...');
  const wrapperUrl = `${site.baseUrl}/fe/careers/platform-engineer`;
  const wrapper = await openTab(
    cdp,
    wrapperUrl,
    `document.readyState === 'complete' && Boolean(document.getElementById('grnhse_iframe'))`,
  );
  const greenhouse = await sw(`${tabIdFor(wrapperUrl)}
    let frameIds = [];
    for (let attempt = 0; attempt < 40 && !frameIds.length; attempt += 1) {
      frameIds = await probeApplicationFrames(tab.id);
      if (!frameIds.length) await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const [fill] = await executeWithDeps({ target: { tabId: tab.id, frameIds },
      func: fillFormFromVault, args: [{ ...${vault}, returnPreview: true }] });
    const question = fill.result.remaining.find((item) => item.kind === 'question' && item.required);
    const pdf = btoa('%PDF-1.4 fixture');
    const [attach] = await executeWithDeps({ target: { tabId: tab.id, documentIds: [fill.documentId] },
      func: fillFormFromVault, args: [{ expectedPageUrl: fill.result.pageUrl,
        attachFiles: [{ role: 'resume', name: 'Sam_Rivera.pdf', type: 'application/pdf', base64: pdf }] }] });
    const [answer] = await executeWithDeps({ target: { tabId: tab.id, documentIds: [fill.documentId] },
      func: fillFormFromVault, args: [{ expectedPageUrl: fill.result.pageUrl,
        fieldAnswers: [{ key: question.key, answer: 'The platform work.' }] }] });
    const [stale] = await executeWithDeps({ target: { tabId: tab.id, documentIds: [fill.documentId] },
      func: fillFormFromVault, args: [{ expectedPageUrl: ${JSON.stringify(wrapperUrl)},
        fieldAnswers: [{ key: question.key, answer: 'x' }] }] });
    const [values] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds },
      func: () => ({ first: document.getElementById('first_name').value, email: document.getElementById('email').value,
        resume: document.getElementById('resume').files[0]?.name || '', why: document.getElementById('question_1').value,
        gender: document.getElementById('gender').value }) });
    return { frameIds, remaining: fill.result.remaining, attached: attach.result.attached,
      answered: answer.result.results, stale: stale.result, values: values.result };`);
  assert.equal(greenhouse.frameIds.length, 1);
  assert.notEqual(greenhouse.frameIds[0], 0, 'the application lives in the embedded frame');
  assert.deepEqual(greenhouse.remaining.map((item) => [item.label, item.kind]).sort(), [
    ['Gender', 'eeo'],
    ['Resume/CV', 'file'],
    ['Why do you want to join Acme?', 'question'],
  ]);
  assert.deepEqual(greenhouse.attached, ['resume']);
  assert.equal(greenhouse.answered[0].status, 'filled');
  assert.equal(greenhouse.stale, -1, 'commands refuse a document showing another page');
  assert.deepEqual(greenhouse.values, {
    first: 'Sam',
    email: VAULT.email,
    resume: 'Sam_Rivera.pdf',
    why: 'The platform work.',
    gender: '',
  });
  await cdp.send('Target.closeTarget', { targetId: wrapper.targetId });

  console.log('   c. Lever apply page...');
  const leverUrl = `${site.baseUrl}/fe/lever/apply`;
  const lever = await openTab(cdp, leverUrl, `document.readyState === 'complete'`);
  const leverRun = await sw(`${tabIdFor(leverUrl)}
    const frameIds = await probeApplicationFrames(tab.id);
    const [fill] = await executeWithDeps({ target: { tabId: tab.id, frameIds },
      func: fillFormFromVault, args: [{ ...${vault}, returnPreview: true }] });
    return { frameIds, remaining: fill.result.remaining };`);
  assert.deepEqual(leverRun.frameIds, [0]);
  const leverPage = await cdp.evalInSession(
    lever.sessionId,
    `Object.fromEntries([...document.querySelectorAll('#application-form [name]')]
      .filter((el) => el.type !== 'file').map((el) => [el.name, el.value]))`,
  );
  assert.deepEqual(leverPage, {
    name: 'Sam Rivera',
    email: VAULT.email,
    phone: VAULT.phone,
    org: 'Globex',
    'urls[LinkedIn]': VAULT.linkedinUrl,
    comments: '',
    'eeo[gender]': '',
    'eeo[race]': '',
    'eeo[veteran]': '',
  });
  assert.deepEqual(
    leverRun.remaining.filter((item) => item.kind === 'eeo').map((item) => item.label),
    ['Gender', 'Race', 'Veteran status'],
  );
  assert.ok(leverRun.remaining.some((item) => item.kind === 'file' && item.role === 'resume'));
  await cdp.send('Target.closeTarget', { targetId: lever.targetId });
}
