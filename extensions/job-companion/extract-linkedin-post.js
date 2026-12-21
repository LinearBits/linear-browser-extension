// LinkedIn hiring-post detection, scoping, and structured analysis for
// extract.js (pageDep registrar).
export function registerExtractLinkedInPost() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.findLinkedInPost) return ns;

  ns.findLinkedInPost = function findLinkedInPost({
    doc,
    pageUrl,
    pagePath,
    linkedinPermalink,
    linkedinPostMode,
    queryText,
  }) {
    if (!linkedinPostMode) return null;
    const { text, canonical, atsFor, linkedinUrnFromPath, linkedinUrnOf } = ns;
    const {
      queryOne,
      queryAll,
      tidyLines,
      richText,
      personName,
      profileUrl,
      tidyRole,
      roleCaptures,
      recoverUrl,
      atsTenant,
      ageFromRelative,
      workplaceFrom,
    } = ns.parsers;

    const pathUrn = linkedinPermalink ? linkedinUrnFromPath(pagePath) : '';
    const urnOf = linkedinUrnOf;

    const analyzeLinkedInPost = (container, selectionText = '') => {
      const commentScope =
        '.comments-comments-list, .comments-comment-item, .comments-comment-entity, .comments-container, .feed-shared-update-v2__comments-container, .comments-comment-list__container';
      const inComments = (element) => {
        try {
          return Boolean(element?.closest?.(commentScope));
        } catch {
          return false;
        }
      };
      const within = (parent, child) => {
        try {
          return parent === child || Boolean(parent?.contains?.(child));
        } catch {
          return false;
        }
      };
      const root = container === doc ? doc.body || doc : container;
      const textNodes = [];
      for (const selector of [
        '.update-components-text',
        '.feed-shared-inline-show-more-text',
        '.feed-shared-update-v2__description',
        '.feed-shared-update-v2__commentary',
        '[data-test-id="main-feed-activity-card__commentary"]',
        '.attributed-text-segment-list__content',
      ]) {
        for (const element of queryAll(root, selector)) {
          if (textNodes.length >= 4 || inComments(element)) continue;
          if (textNodes.some((node) => within(node, element))) continue;
          for (let index = textNodes.length - 1; index >= 0; index -= 1) {
            if (within(element, textNodes[index])) textNodes.splice(index, 1);
          }
          textNodes.push(element);
        }
      }
      let body = tidyLines(
        textNodes
          .map((node) => richText(node))
          .filter(Boolean)
          .join('\n\n'),
      );
      if (!body) body = richText(root);
      if (!body && linkedinPermalink)
        body = tidyLines(
          queryText(['meta[property="og:description"]', 'meta[name="description"]']),
        );

      const actorTitle =
        queryOne(root, '.update-components-actor__title') ||
        queryOne(root, '.update-components-actor__name') ||
        queryOne(root, '.feed-shared-actor__name') ||
        queryOne(root, '.update-components-actor__single-line-truncate');
      const actorLink =
        [
          'a.update-components-actor__meta-link',
          '.update-components-actor__container a[href*="/in/"]',
          '.update-components-actor__container a[href*="/company/"]',
          'a.update-components-actor__image',
          '.update-components-actor a[href*="/in/"]',
          '.update-components-actor a[href*="/company/"]',
          '[data-test-id="main-feed-activity-card__entity-lockup"] a[href]',
          '.feed-shared-actor a[href]',
        ]
          .map((selector) => queryOne(root, selector))
          .find(Boolean) ||
        queryAll(root, 'a[href*="/in/"], a[href*="/company/"]').find(
          (anchor) =>
            !inComments(anchor) &&
            !textNodes.some((node) => within(node, anchor)) &&
            !anchor.closest?.('.update-components-header'),
        ) ||
        null;
      const authorUrl = profileUrl(
        actorLink?.getAttribute?.('href') || actorLink?.href || '',
        pageUrl,
      );
      const authorIsCompany = /\/(?:company|showcase|school)\//i.test(authorUrl);
      const author =
        personName(richText(actorTitle, 300)) ||
        personName(richText(actorLink, 300).split('\n')[0]) ||
        personName(actorLink?.getAttribute?.('aria-label'));
      const authorHeadline = text(
        richText(
          queryOne(root, '.update-components-actor__description') ||
            queryOne(root, '.feed-shared-actor__description'),
          300,
        ).replace(/\n+/g, ' '),
        160,
      );
      const agoRaw = text(
        richText(
          queryOne(root, '.update-components-actor__sub-description') ||
            queryOne(root, '.feed-shared-actor__sub-description') ||
            queryOne(root, 'time'),
          160,
        ).replace(/\n+/g, ' '),
        160,
      );
      const postedAgo = text(agoRaw.split(/\s*[•·]\s*/)[0], 40);

      const links = [];
      const atsUrls = [];
      const jobCards = [];
      const mentions = [];
      const companyMentions = [];
      const emails = [];
      const addEmail = (raw) => {
        const email = text(raw, 140).toLowerCase();
        if (
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
          !emails.includes(email) &&
          emails.length < 3
        )
          emails.push(email);
      };
      const pushAts = (realUrl, shortUrl = '', truncated = false) => {
        const provider = atsFor(realUrl);
        if (provider === 'generic' || provider === 'linkedin' || provider === 'indeed') return;
        const key = canonical(realUrl);
        if (!key || atsUrls.some((item) => canonical(item.url) === key)) return;
        atsUrls.push({ url: realUrl, shortUrl, truncated });
      };
      const jobCardFrom = (anchor, id) => {
        const card =
          anchor.closest?.(
            '.update-components-entity, .feed-shared-job-card, .update-components-job, .feed-shared-entity, .job-card-container, .update-components-article, [data-job-id]',
          ) || anchor;
        const firstLine = (element) => text(richText(element, 400).split('\n')[0], 160);
        let cardTitle =
          firstLine(
            queryOne(
              card,
              '[class*="entity__title"], [class*="job-card__title"], [class*="__title"], h3, h2, strong',
            ),
          ) ||
          text(anchor.getAttribute?.('aria-label'), 160) ||
          firstLine(anchor);
        if (/https?:|www\.|linkedin\.com|^lnkd\.in/i.test(cardTitle)) cardTitle = '';
        const subtitle = text(
          richText(
            queryOne(
              card,
              '[class*="entity__subtitle"], [class*="__subtitle"], [class*="company"]',
            ),
            300,
          ).replace(/\n+/g, ' '),
          200,
        );
        const caption = text(
          richText(
            queryOne(
              card,
              '[class*="entity__description"], [class*="__caption"], [class*="location"]',
            ),
            300,
          ).replace(/\n+/g, ' '),
          160,
        );
        const [companyPart = '', ...rest] = subtitle.split(/\s*[·•]\s*/);
        return {
          id,
          url: `https://www.linkedin.com/jobs/view/${id}`,
          title: cardTitle,
          company: text(companyPart, 120),
          location: text(rest.join(' · ') || caption, 120),
        };
      };
      for (const anchor of queryAll(root, 'a[href]').slice(0, 150)) {
        if (inComments(anchor)) continue;
        const rawHref = String(anchor.getAttribute?.('href') || anchor.href || '').trim();
        if (!rawHref) continue;
        const label = text(anchor.textContent || anchor.getAttribute?.('aria-label'), 200);
        if (/^mailto:/i.test(rawHref)) {
          addEmail(rawHref.replace(/^mailto:/i, '').split('?')[0]);
          continue;
        }
        let resolved = null;
        try {
          resolved = new URL(rawHref, pageUrl);
        } catch {
          continue;
        }
        if (!/^https?:$/.test(resolved.protocol)) continue;
        const host = resolved.hostname.toLowerCase().replace(/^www\./, '');
        const inText = textNodes.some((node) => within(node, anchor));
        let realUrl = '';
        let truncated = false;
        if (/(^|\.)linkedin\.com$/.test(host)) {
          const path = resolved.pathname;
          if (/^\/(?:redir\/redirect|safety\/go)\/?$/i.test(path)) {
            const target = resolved.searchParams.get('url') || '';
            if (/^https?:\/\//i.test(target)) realUrl = target;
          } else {
            const jobId =
              path.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})(?:\/|$)/i)?.[1] ||
              (/^\/jobs\//i.test(path) ? resolved.searchParams.get('currentJobId') || '' : '');
            if (jobId) {
              if (!jobCards.some((card) => card.id === jobId) && jobCards.length < 5)
                jobCards.push(jobCardFrom(anchor, jobId));
            } else if (inText && /^\/in\//i.test(path)) {
              const url = profileUrl(resolved.href, pageUrl);
              if (url && url !== authorUrl && !mentions.some((item) => item.url === url))
                mentions.push({ name: personName(label), url });
            } else if (inText && /^\/company\//i.test(path) && personName(label)) {
              companyMentions.push(personName(label));
            }
            continue;
          }
        } else if (host === 'lnkd.in') {
          const recovered = recoverUrl(label);
          if (recovered) {
            realUrl = recovered.url;
            truncated = recovered.truncated;
          }
        } else {
          realUrl = resolved.href;
        }
        const shown = host === 'lnkd.in' ? resolved.href : realUrl;
        if (shown && links.length < 10 && !links.some((item) => item.url === shown)) {
          links.push({
            url: shown,
            label: text(label, 120),
            ats: atsFor(realUrl || resolved.href),
            resolvedUrl: realUrl,
            truncated,
          });
        }
        if (realUrl) pushAts(realUrl, host === 'lnkd.in' ? resolved.href : '', truncated);
      }
      const atsUrlPattern =
        /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:greenhouse\.io|grnh\.se|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|workable\.com|rippling\.com|jobvite\.com|recruitee\.com|breezy\.hr|bamboohr\.com|applytojob\.com|icims\.com|pinpointhq\.com|dover\.com|gem\.com|personio\.(?:de|com)|eightfold\.ai|successfactors\.(?:com|eu)|taleo\.net)\/[^\s<>"'()[\]{}]*/gi;
      for (const match of body.matchAll(atsUrlPattern)) {
        if (atsUrls.length >= 6) break;
        const recovered = recoverUrl(match[0]);
        if (recovered) pushAts(recovered.url, '', recovered.truncated);
      }
      for (const match of body.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])
        addEmail(match);
      const hashtags = [];
      for (const tag of body.match(/#[\p{L}\p{N}_]{2,40}/gu) || []) {
        if (
          !hashtags.some((item) => item.toLowerCase() === tag.toLowerCase()) &&
          hashtags.length < 10
        )
          hashtags.push(tag);
      }

      const roles = [];
      const addRole = (value, verbatim = false) => {
        const role = verbatim ? text(value, 120) : tidyRole(value);
        if (!role || /https?:|www\.|linkedin\.com/i.test(role)) return;
        if (!roles.some((item) => item.toLowerCase() === role.toLowerCase())) roles.push(role);
      };
      if (selectionText && selectionText.length <= 90) addRole(selectionText);
      for (const card of jobCards) if (card.title) addRole(card.title, true);
      for (const piece of roleCaptures(body)) addRole(piece);
      for (const line of body.split('\n').slice(0, 60)) {
        const role = tidyRole(line);
        if (!role) continue;
        const bullet = /^\s*(?:[-*•▪◦●►→>]|\p{Extended_Pictographic}|\d{1,2}[.)]\s)/u.test(line);
        const core = line
          .replace(/^[^\p{L}\p{N}]+/u, '')
          .replace(/\(.*?\)/g, '')
          .trim();
        if (bullet || role.length >= core.length * 0.5) addRole(role);
      }

      const companyToken = "[A-Z0-9][\\w&'’+.-]*";
      const cleanCompany = (value) => {
        const candidate = text(value, 120)
          .replace(/^[@\s]+/, '')
          .replace(/['’]s$/i, '')
          .replace(/[\s.,!:;)\]]+$/, '')
          .trim();
        if (!candidate || candidate.length > 80 || candidate.split(/\s+/).length > 6) return '';
        if (
          /^(?:we|i|he|she|they|it|team|my|our|this|that|who|everyone|someone|anyone|hiring|now|currently|us|you|the|a|an|and|linkedin|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(
            candidate,
          )
        )
          return '';
        if (!authorIsCompany && author && candidate.toLowerCase() === author.toLowerCase())
          return '';
        return candidate;
      };
      let textCompany = '';
      for (const match of body.matchAll(
        new RegExp(
          `(?:^|[\\s(@])(${companyToken}(?:\\s+(?:${companyToken}|&|of))*?)\\s+(?:is|are)\\s+(?:now\\s+|actively\\s+|currently\\s+)?hiring\\b`,
          'gm',
        ),
      )) {
        textCompany = cleanCompany(match[1]);
        if (textCompany) break;
      }
      if (!textCompany) textCompany = companyMentions.map(cleanCompany).find(Boolean) || '';
      if (!textCompany) {
        const hiringSentences = body
          .split(/\n|(?<=[.!?])\s+/)
          .filter((sentence) =>
            /\bhiring\b|\bjoin\b|\blooking\s+for\b|\bopen\s+roles?\b/i.test(sentence),
          )
          .slice(0, 6);
        for (const sentence of hiringSentences) {
          const match = sentence.match(
            new RegExp(`(?:\\bat\\s+|@\\s?)(${companyToken}(?:\\s+${companyToken}){0,3})`),
          );
          textCompany = cleanCompany(match?.[1]);
          if (textCompany) break;
        }
      }
      const headlineCompany = cleanCompany(
        authorHeadline.match(
          /(?:\bat\s+|@\s*)([^|•·,;()\n]+?)(?=\s*(?:[|•·,;(]|\s[-–—]\s|$))/i,
        )?.[1],
      );
      const tenantCompany = atsUrls.map((item) => atsTenant(item.url)).find(Boolean) || '';
      const company =
        jobCards.find((card) => card.company)?.company ||
        textCompany ||
        (authorIsCompany ? author : '') ||
        tenantCompany ||
        headlineCompany ||
        '';

      const techWords =
        /\b(?:python|java|go|golang|rust|kotlin|swift|react|node|typescript|javascript|ruby|scala|php|sql|aws|gcp|azure|kubernetes)\b/i;
      const placeCandidates = [
        body.match(/📍\s*([^\n]{2,80})/u)?.[1],
        body.match(/\blocation\s*[:\-–—]\s*([^\n]{2,80})/i)?.[1],
        body.match(/\bbased\s+(?:in|out\s+of)\s+([A-Z][\w '’-]*(?:,\s*[A-Z][\w '’-]*)?)/)?.[1],
        body.match(
          /\bin\s+([A-Z][a-zA-Z.'’-]+(?:\s+[A-Z][a-zA-Z.'’-]+){0,2},\s*(?:[A-Z]{2}\b|[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?))/,
        )?.[1],
      ];
      const place =
        placeCandidates
          .map((candidate) =>
            text(candidate, 80)
              .split(/\s+[|•·]\s+|\s+[-–—]\s+|\.(?:\s|$)|\s+(?:https?:\/\/|www\.)/)[0]
              .replace(/[.!;,]+$/, '')
              .trim(),
          )
          .find((candidate) => candidate && !techWords.test(candidate)) || '';
      const workplace = workplaceFrom(body.slice(0, 2500));
      const location =
        jobCards.find((card) => card.location)?.location ||
        (place && workplace && !new RegExp(workplace.replace('-', '[\\s-]*'), 'i').test(place)
          ? `${place} (${workplace})`
          : place || workplace);

      const strong = [];
      const weak = [];
      const check = (list, label, pattern) => {
        if (pattern.test(body) && !list.includes(label)) list.push(label);
      };
      check(
        strong,
        '#hiring',
        /#(?:hiring|nowhiring|wearehiring|werehiring|hiringnow|jobopening|jobopenings|opentohire)\b/i,
      );
      check(
        strong,
        "we're hiring",
        /\bwe(?:['’]re|\s+are)\s+(?:now\s+|actively\s+|currently\s+)?hiring\b/i,
      );
      check(strong, 'is hiring', /\bis\s+(?:now\s+|actively\s+|currently\s+)?hiring\b/i);
      check(
        strong,
        'hiring',
        /\b(?:i['’]m|i\s+am|now)\s+hiring\b|\bhiring\s+(?:an?\s|for\s|multiple\s|several\s|\d+\s)/i,
      );
      check(
        strong,
        'join our team',
        /\bjoin\s+(?:my|our)\s+(?:[\w-]+\s+){0,2}team\b|\bcome\s+(?:work|join)\s+(?:with\s+)?us\b/i,
      );
      check(
        strong,
        'open roles',
        /\bopen\s+(?:roles?|positions?|reqs?|headcount)\b|\b(?:roles?|positions?)\s+(?:open|available)\b/i,
      );
      check(strong, 'apply', /\bapply\s+(?:here|now|below|via|through|at|today|using)\b/i);
      check(weak, 'looking for', /\blooking\s+for\s+(?:an?|our)\s+/i);
      check(
        weak,
        'DM me',
        /\b(?:dm|message|inbox)\s+me\b|\bsend\s+me\s+(?:a\s+)?(?:dm|message)\b/i,
      );
      check(weak, 'referral', /\breferrals?\b|\brefer\s+(?:you|someone|a\s+friend)\b/i);
      const structural = [];
      if (jobCards.length) structural.push('LinkedIn job card');
      if (atsUrls.length) structural.push('ATS link');
      const seeker =
        /#opentowork\b|\bopen\s+to\s+work\b|\b(?:i['’]m|i\s+am)\s+(?:currently\s+|actively\s+)?(?:looking|searching|seeking)\s+(?:for\s+)?(?:a\s+|my\s+next\s+)?(?:new\s+)?(?:role|job|position|opportunit)/i.test(
          body,
        );
      const employerVoice =
        /\bwe(?:['’]re|\s+are)\s+hiring\b|\bis\s+hiring\b|\bjoin\s+(?:my|our)\b/i.test(body);
      let hiring =
        structural.length > 0 ||
        (roles.length > 0 && strong.length + weak.length > 0) ||
        strong.length >= 2;
      if (seeker && structural.length === 0 && !employerVoice) hiring = false;
      const hiringSignals = [...strong, ...weak, ...structural].slice(0, 10);
      const urn = urnOf(container) || pathUrn;
      return {
        container,
        urn,
        permalink: urn
          ? `https://www.linkedin.com/feed/update/${urn}`
          : linkedinPermalink
            ? pageUrl
            : '',
        text: body,
        author,
        authorHeadline,
        authorUrl,
        authorIsCompany,
        postedAgo,
        ageDays: ageFromRelative(postedAgo),
        roles: roles.slice(0, 5),
        title: roles[0] || '',
        company: text(company, 120),
        location: text(location, 120),
        links,
        atsUrls,
        jobCards,
        hashtags,
        emails,
        mentions: mentions.slice(0, 3),
        hiringSignals,
        hiring,
      };
    };

    let containers = [];
    for (const selector of [
      '[data-urn*="urn:li:activity"]',
      '[data-urn*="urn:li:share"]',
      '[data-urn*="urn:li:ugcPost"]',
      'div[data-id^="urn:li:activity"]',
      '[data-activity-urn]',
      '.feed-shared-update-v2',
      '[data-test-id="main-feed-activity-card"]',
      'article',
    ]) {
      for (const element of queryAll(doc, selector)) {
        if (!containers.includes(element) && containers.length < 80) containers.push(element);
      }
    }
    containers = containers
      .filter(
        (element) =>
          !containers.some((other) => {
            try {
              return other !== element && Boolean(other.contains?.(element));
            } catch {
              return false;
            }
          }),
      )
      .slice(0, 30);
    let selectionNode = null;
    let selectionText = '';
    try {
      const selection = doc.getSelection?.() || doc.defaultView?.getSelection?.() || null;
      selectionText = text(selection?.toString?.(), 400);
      if (selectionText && selection.rangeCount !== 0) {
        const node = selection.anchorNode || selection.focusNode || null;
        selectionNode =
          node?.nodeType === 1 ? node : node?.parentElement || node?.parentNode || null;
      }
    } catch {
      selectionNode = null;
    }
    if (selectionNode) {
      const selected = containers.find((element) => {
        try {
          return element === selectionNode || Boolean(element.contains?.(selectionNode));
        } catch {
          return false;
        }
      });
      if (selected) return analyzeLinkedInPost(selected, selectionText);
    }
    if (linkedinPermalink) {
      const pathId = pathUrn.split(':').at(-1);
      const main =
        (pathId && containers.find((element) => urnOf(element).endsWith(`:${pathId}`))) ||
        containers[0] ||
        queryOne(doc, 'main') ||
        doc;
      return analyzeLinkedInPost(main);
    }
    let viewportHeight = 0;
    try {
      viewportHeight =
        Number(
          doc.defaultView?.innerHeight || (typeof window !== 'undefined' ? window.innerHeight : 0),
        ) || 0;
    } catch {
      viewportHeight = 0;
    }
    const scored = containers.map((element) => {
      let visible = 0;
      let height = 0;
      try {
        const rect = element.getBoundingClientRect?.();
        const top = Number(rect?.top);
        const bottom = Number(rect?.bottom);
        height = Number(rect?.height) || bottom - top || 0;
        if (viewportHeight > 0 && Number.isFinite(top) && Number.isFinite(bottom))
          visible = Math.max(0, Math.min(bottom, viewportHeight) - Math.max(top, 0));
      } catch {
        visible = 0;
      }
      const inView =
        visible > 0 &&
        (visible >= viewportHeight * 0.25 || (height > 0 && visible >= height * 0.5));
      return { element, visible, inView };
    });
    const geometry = scored.some((item) => item.visible > 0);
    const pool = geometry
      ? scored.filter((item) => item.inView).sort((left, right) => right.visible - left.visible)
      : scored;
    for (const item of pool) {
      const analysis = analyzeLinkedInPost(item.element);
      if (analysis.hiring) return analysis;
    }
    return null;
  };
  return ns;
}
registerExtractLinkedInPost.isPageDep = true;
registerExtractLinkedInPost.provides = '__ljExtract.findLinkedInPost';
