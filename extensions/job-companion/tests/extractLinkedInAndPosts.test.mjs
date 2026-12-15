import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeJobUrl, extractJobPage } from '../extract.js';

// LinkedIn job-page hardening and hiring-post mode run against a real DOM
// (happy-dom) through the injected, self-contained copy of extractJobPage.
const { Window } = await import('happy-dom');
const injectedExtractJobPage = Function(`"use strict"; return (${extractJobPage.toString()});`)();
const withLinkedInDom = async (url, { title = 'LinkedIn', html = '', setup } = {}, run) => {
  const window = new Window({ url });
  try {
    window.document.title = title;
    window.document.body.innerHTML = html;
    setup?.(window.document);
    return await run(window.document);
  } finally {
    await window.happyDOM.close();
  }
};
const hiringPost = ({ urn, actor, text, extra = '', wrapper = 'data-urn' }) => `
  <div class="feed-shared-update-v2" ${wrapper}="${urn}">
    <div class="update-components-actor"><div class="update-components-actor__container">
      <a class="update-components-actor__meta-link" href="${actor.href}">
        <span class="update-components-actor__title"><span dir="ltr"><span aria-hidden="true">${actor.name}</span><span class="visually-hidden">${actor.name}</span></span><span class="update-components-actor__supplementary-actor-info"> • 2nd</span></span>
        <span class="update-components-actor__description"><span aria-hidden="true">${actor.headline || ''}</span></span>
        <span class="update-components-actor__sub-description"><span aria-hidden="true">${actor.ago || '1d'} • Edited • </span><span class="visually-hidden">ago</span></span>
      </a>
    </div></div>
    <div class="feed-shared-update-v2__description">
      <div class="update-components-text"><span dir="ltr">${text}</span></div>
      <button class="feed-shared-inline-show-more-text__see-more-less-toggle">…more</button>
    </div>
    ${extra}
  </div>`;

test('LinkedIn job page falls back to document.title and reads insight pills, applicants, and hiring team', async () => {
  const html = `
    <div class="job-details-jobs-unified-top-card__tertiary-description-container">
      <span>Austin, TX</span> <span>·</span> <span>2 days ago</span> <span>·</span> <span>Over 100 applicants</span>
    </div>
    <div class="job-details-fit-level-preferences">
      <button><span>$150K/yr - $190K/yr</span></button><button><span>Remote</span></button><button><span>Full-time</span></button>
    </div>
    <div id="job-details"><h2>About the job</h2><p>Build reliable payment services with Go, PostgreSQL and Kubernetes for millions of customers. You will own services end to end.</p></div>
    <div class="job-details-people-who-can-help__section"><h2>Meet the hiring team</h2>
      <div class="hirer-card__hirer-information">
        <a href="/in/sam-manager/?miniProfileUrn=abc"><strong><span aria-hidden="true">Sam Manager</span><span class="visually-hidden">Sam Manager</span></strong> <span>• 2nd</span></a>
        <div class="hirer-card__hirer-job-title">Engineering Manager at Acme Corp</div>
      </div>
    </div>`;
  const job = await withLinkedInDom(
    'https://www.linkedin.com/jobs/view/4012345678/?trackingId=abc',
    { title: '(3) Senior Software Engineer | Acme Corp | LinkedIn', html },
    (doc) => injectedExtractJobPage('https://www.linkedin.com/jobs/view/4012345678/?trackingId=abc', doc),
  );
  assert.equal(job.title, 'Senior Software Engineer');
  assert.equal(job.company, 'Acme Corp');
  assert.equal(job.location, 'Austin, TX');
  assert.ok(job.description.includes('payment services'));
  assert.equal(job.fingerprint, 'linkedin:4012345678');
  assert.equal(job.insights.workplaceType, 'Remote');
  assert.deepEqual(job.insights.employmentTypes, ['Full-time']);
  assert.equal(job.insights.salary.min, 150000);
  assert.equal(job.insights.salary.max, 190000);
  assert.equal(job.insights.salary.unit, 'year');
  assert.ok(job.insights.signals.includes('Compensation from LinkedIn job insight'));
  assert.deepEqual(job.insights.applicants, { count: 100, display: 'Over 100 applicants', qualifier: 'over' });
  assert.equal(job.insights.postingHealth.ageDays, 2);
  const hiringTeam = job.contacts.filter((contact) => contact.name === 'Sam Manager');
  assert.equal(hiringTeam.length, 1, JSON.stringify(job.contacts));
  assert.equal(hiringTeam[0].source, 'linkedin-hiring-team');
  assert.equal(hiringTeam[0].linkedinUrl, 'https://www.linkedin.com/in/sam-manager');
  assert.equal(hiringTeam[0].role, 'Hiring team · Engineering Manager at Acme Corp');
  assert.equal(job.post, null);

  const guest = extractJobPage('https://www.linkedin.com/jobs/view/4012345678/', {
    title: 'Acme Corp hiring Senior Software Engineer in Austin, TX | LinkedIn',
    querySelectorAll: () => [],
    querySelector: () => null,
  });
  assert.equal(guest.title, 'Senior Software Engineer');
  assert.equal(guest.company, 'Acme Corp');
  assert.equal(guest.location, 'Austin, TX');
});

test('LinkedIn post permalink recovers the Greenhouse link from lnkd.in anchor text', async () => {
  const url =
    'https://www.linkedin.com/posts/jane-recruiter_hiring-activity-7234567890123456789-AbCd?utm_source=share&utm_medium=member_desktop';
  const html = hiringPost({
    urn: 'urn:li:activity:7234567890123456789',
    actor: {
      href: 'https://www.linkedin.com/in/jane-recruiter?miniProfileUrn=urn',
      name: 'Jane Recruiter',
      headline: 'Senior Technical Recruiter | Talent Partner',
      ago: '3d',
    },
    text: `We're hiring a Senior Backend Engineer to build our payments platform!<br><br>📍 Austin, TX (Hybrid)<br>💰 $150K-$190K + equity<br><br>Apply here: <a href="https://lnkd.in/gAbC123">boards.greenhouse.io/acme/jobs/4567890</a><br>Questions? Email jane.recruiter@acme.example.com<br><br><a href="https://www.linkedin.com/feed/hashtag/?keywords=hiring"><span aria-hidden="true">hashtag</span>#hiring</a> <a href="https://www.linkedin.com/feed/hashtag/?keywords=golang">hashtag#golang</a>`,
    extra: `<div class="feed-shared-update-v2__comments-container"><article class="comments-comment-entity"><a href="https://www.linkedin.com/in/random-commenter">Random Commenter</a><div class="update-components-text">Great role! See also boards.greenhouse.io/other/jobs/1111111</div></article></div>`,
  });
  const job = await withLinkedInDom(url, { title: 'Jane Recruiter on LinkedIn', html }, (doc) =>
    injectedExtractJobPage(url, doc),
  );
  assert.equal(job.detection.method, 'linkedin-post');
  assert.ok(job.detection.confidence >= 0.82, String(job.detection.confidence));
  assert.equal(job.source, 'LinkedIn post');
  assert.equal(job.ats, 'greenhouse');
  assert.equal(job.externalId, '4567890');
  assert.equal(job.fingerprint, 'greenhouse:boards.greenhouse.io/acme:4567890');
  assert.equal(job.applyUrl, 'https://boards.greenhouse.io/acme/jobs/4567890');
  assert.equal(job.canonicalUrl, 'https://linkedin.com/feed/update/urn:li:activity:7234567890123456789');
  assert.equal(job.title, 'Senior Backend Engineer');
  assert.equal(job.company, 'Acme');
  assert.equal(job.location, 'Austin, TX (Hybrid)');
  assert.equal(job.insights.workplaceType, 'Hybrid');
  assert.equal(job.insights.salary.min, 150000);
  assert.equal(job.insights.salary.max, 190000);
  assert.ok(job.description.includes('\n'), 'post text keeps its line breaks');
  assert.equal(job.post.kind, 'linkedin-post');
  assert.equal(job.post.url, 'https://www.linkedin.com/feed/update/urn:li:activity:7234567890123456789');
  assert.equal(job.post.author, 'Jane Recruiter');
  assert.equal(job.post.authorHeadline, 'Senior Technical Recruiter | Talent Partner');
  assert.equal(job.post.authorUrl, 'https://www.linkedin.com/in/jane-recruiter');
  assert.equal(job.post.postedAgo, '3d');
  assert.deepEqual(job.post.roles, ['Senior Backend Engineer']);
  assert.deepEqual(job.post.hashtags, ['#hiring', '#golang']);
  assert.ok(job.post.hiringSignals.includes("we're hiring"));
  assert.ok(job.post.hiringSignals.includes('ATS link'));
  assert.ok(!job.post.text.includes('Random Commenter'), 'comments are not post text');
  assert.deepEqual(job.post.links, [
    {
      url: 'https://lnkd.in/gAbC123',
      label: 'boards.greenhouse.io/acme/jobs/4567890',
      ats: 'greenhouse',
      resolvedUrl: 'https://boards.greenhouse.io/acme/jobs/4567890',
      truncated: false,
    },
  ]);
  assert.equal(job.contacts.length, 1, JSON.stringify(job.contacts));
  assert.deepEqual(job.contacts[0], {
    name: 'Jane Recruiter',
    role: 'Senior Technical Recruiter | Talent Partner',
    email: 'jane.recruiter@acme.example.com',
    linkedinUrl: 'https://www.linkedin.com/in/jane-recruiter',
    source: 'linkedin-post-author',
  });
});

test('LinkedIn feed picks the hiring post in view and its embedded job card', async () => {
  const marathon = hiringPost({
    urn: 'urn:li:activity:7111111111111111111',
    actor: { href: '/in/alex-runner', name: 'Alex Runner', headline: 'Engineer at Acme' },
    text: 'Thrilled to share that I just finished my first marathon! Thanks to everyone at Acme for the support.',
  });
  const globex = `<div data-id="urn:li:activity:7222222222222222222">${hiringPost({
    urn: 'urn:li:activity:7222222222222222222',
    actor: { href: 'https://www.linkedin.com/company/globex/posts/?feedView=all', name: 'Globex', headline: '12,345 followers' },
    text: 'Globex is hiring! Join our platform team.',
    extra: `<div class="update-components-entity"><a href="/jobs/view/3999999999/?trackingId=abc"><div class="update-components-entity__title">Staff Platform Engineer</div><div class="update-components-entity__subtitle">Globex · Berlin, Germany (Hybrid)</div></a></div>`,
  })}</div>`;
  const html = marathon + globex;
  const feedUrl = 'https://www.linkedin.com/feed/';
  const setRects = (doc, rects) => {
    const posts = [...doc.querySelectorAll('.feed-shared-update-v2')];
    const outer = doc.querySelector('[data-id]');
    posts[0].getBoundingClientRect = () => rects[0];
    outer.getBoundingClientRect = () => rects[1];
  };

  const job = await withLinkedInDom(feedUrl, { html }, (doc) => injectedExtractJobPage(feedUrl, doc));
  assert.equal(job.detection.method, 'linkedin-post');
  assert.equal(job.post.author, 'Globex');
  assert.equal(job.post.authorUrl, 'https://www.linkedin.com/company/globex');
  assert.equal(job.canonicalUrl, 'https://linkedin.com/feed/update/urn:li:activity:7222222222222222222');
  assert.equal(job.ats, 'linkedin');
  assert.equal(job.externalId, '3999999999');
  assert.equal(job.fingerprint, 'linkedin:3999999999');
  assert.equal(job.applyUrl, 'https://linkedin.com/jobs/view/3999999999');
  assert.equal(job.title, 'Staff Platform Engineer');
  assert.equal(job.company, 'Globex');
  assert.equal(job.location, 'Berlin, Germany (Hybrid)');
  assert.ok(job.post.hiringSignals.includes('LinkedIn job card'));
  assert.ok(job.detection.confidence >= 0.82);
  assert.equal(job.contacts.length, 0, 'a company page author is not a person contact');

  const scrolledPast = await withLinkedInDom(
    feedUrl,
    {
      html,
      setup: (doc) =>
        setRects(doc, [
          { top: 0, bottom: 700, height: 700 },
          { top: 690, bottom: 1400, height: 710 },
        ]),
    },
    (doc) => injectedExtractJobPage(feedUrl, doc),
  );
  assert.equal(scrolledPast.post, null, 'a hiring post barely peeking into view is not chosen');
  assert.ok(scrolledPast.detection.confidence <= 0.4);
  assert.equal(scrolledPast.externalId, '');
  assert.equal(scrolledPast.company, '');
  assert.equal(scrolledPast.description, '');
  assert.equal(scrolledPast.canonicalUrl, 'https://linkedin.com/feed');

  const inView = await withLinkedInDom(
    feedUrl,
    {
      html,
      setup: (doc) =>
        setRects(doc, [
          { top: -400, bottom: 300, height: 700 },
          { top: 300, bottom: 1010, height: 710 },
        ]),
    },
    (doc) => injectedExtractJobPage(feedUrl, doc),
  );
  assert.equal(inView.externalId, '3999999999');

  const selected = await withLinkedInDom(
    feedUrl,
    {
      html,
      setup: (doc) => {
        const textNode = doc.querySelector('.update-components-text span').firstChild;
        doc.getSelection = () => ({ toString: () => 'first marathon', rangeCount: 1, anchorNode: textNode });
      },
    },
    (doc) => injectedExtractJobPage(feedUrl, doc),
  );
  assert.equal(selected.post.author, 'Alex Runner', 'a selection inside a post wins');
  assert.equal(selected.post.hiring, false);
  assert.ok(selected.detection.confidence <= 0.4);
});

test('LinkedIn post without hiring signals stays a low-confidence non-job', async () => {
  const url = 'https://www.linkedin.com/feed/update/urn:li:activity:7333333333333333333/';
  const html = hiringPost({
    urn: 'urn:li:activity:7333333333333333333',
    actor: { href: '/in/pat-engineer', name: 'Pat Engineer', headline: 'Staff Engineer at Globex' },
    text: "Excited to share that I've started a new position as Staff Engineer at Globex!",
  });
  const job = await withLinkedInDom(url, { html }, (doc) => injectedExtractJobPage(url, doc));
  assert.equal(job.detection.method, 'linkedin-post');
  assert.ok(job.detection.confidence <= 0.4);
  assert.equal(job.post.hiring, false);
  assert.deepEqual(job.post.hiringSignals, []);
  assert.equal(job.ats, 'linkedin');
  assert.equal(job.externalId, '');
  assert.equal(job.canonicalUrl, 'https://linkedin.com/feed/update/urn:li:activity:7333333333333333333');
  assert.deepEqual(job.insights.skills, []);
  assert.equal(job.insights.salary.display, '');
});

test('LinkedIn post with only an lnkd.in link is identified by its permalink from feed or permalink', async () => {
  const urn = 'urn:li:activity:7444444444444444444';
  const html = hiringPost({
    urn,
    actor: { href: '/in/dana-design', name: 'Dana Design', headline: 'Design Lead at Initech' },
    text: `We're hiring a Product Designer in London, UK!<br>Apply: <a href="https://lnkd.in/dXyZ987">lnkd.in/dXyZ987</a> #hiring`,
  });
  const feedUrl = 'https://www.linkedin.com/feed/';
  const permalinkUrl = `https://www.linkedin.com/feed/update/${urn}/?utm_source=share`;
  const fromFeed = await withLinkedInDom(feedUrl, { html }, (doc) => injectedExtractJobPage(feedUrl, doc));
  const fromPermalink = await withLinkedInDom(permalinkUrl, { html }, (doc) =>
    injectedExtractJobPage(permalinkUrl, doc),
  );
  for (const job of [fromFeed, fromPermalink]) {
    assert.equal(job.canonicalUrl, `https://linkedin.com/feed/update/${urn}`);
    assert.equal(job.ats, 'linkedin');
    assert.equal(job.externalId, '');
    assert.match(job.fingerprint, /^url:/);
    assert.equal(job.title, 'Product Designer');
    assert.equal(job.company, 'Initech');
    assert.equal(job.location, 'London, UK');
    assert.equal(job.detection.confidence, 0.72);
    assert.deepEqual(job.post.links, [
      { url: 'https://lnkd.in/dXyZ987', label: 'lnkd.in/dXyZ987', ats: 'generic', resolvedUrl: '', truncated: false },
    ]);
  }
  assert.equal(fromFeed.fingerprint, fromPermalink.fingerprint);
  assert.notEqual(fromFeed.url, fromFeed.canonicalUrl, 'the raw /feed/ URL is never the identity');
});

test('LinkedIn post with a truncated ATS link keeps the lnkd.in redirect as the apply URL', async () => {
  const url = 'https://www.linkedin.com/feed/update/urn:li:activity:7555555555555555555/';
  const html = hiringPost({
    urn: 'urn:li:activity:7555555555555555555',
    actor: { href: '/in/lee-lead', name: 'Lee Lead', headline: 'Engineering Manager @ Hooli | Hiring' },
    text: `Open roles: Senior iOS Engineer, Staff Data Scientist and Engineering Manager<br>Apply via <a href="https://lnkd.in/eQwErTy">https://jobs.lever.co/hooli/1a2b3c4d-aaaa-bbbb…</a>`,
  });
  const job = await withLinkedInDom(url, { html }, (doc) => injectedExtractJobPage(url, doc));
  assert.equal(job.ats, 'lever');
  assert.equal(job.applyUrl, 'https://lnkd.in/eQwErTy');
  assert.equal(job.company, 'Hooli');
  assert.deepEqual(job.post.roles, ['Senior iOS Engineer', 'Staff Data Scientist', 'Engineering Manager']);
  assert.equal(job.post.links[0].truncated, true);
});

test('injected extractor strips candidate, code, cv, and resume params just like canonicalizeJobUrl', async () => {
  const dirtyUrl =
    'https://jobs.example.com/roles/123?ref=job-board&candidate=abc&code=oauth123&cv=v2&resume=r1';
  const expected = 'https://jobs.example.com/roles/123?ref=job-board';
  assert.equal(canonicalizeJobUrl(dirtyUrl), expected);
  const job = await withLinkedInDom(
    dirtyUrl,
    { html: '<h1>Staff Engineer</h1><p>Remote role</p>' },
    (doc) => injectedExtractJobPage(dirtyUrl, doc),
  );
  assert.equal(job.canonicalUrl, expected);
});
