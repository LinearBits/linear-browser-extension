// Recruiter & hiring contact clipper for extract.js (pageDep registrar).
export function registerExtractContacts() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.extractJobContacts) return ns;

  ns.extractJobContacts = function extractJobContacts({
    doc,
    pageUrl,
    linkedinPost,
    linkedinJobPage,
    linkedinPostMode,
    posting,
  }) {
    const { text } = ns;
    const { queryOne, queryAll, richText, personName, profileUrl } = ns.parsers;

    const contacts = [];
    const profileKey = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/^https?:\/\/(?:www\.)?/, '')
        .replace(/[?#].*$/, '')
        .replace(/\/+$/, '');
    const addContact = (rawContact) => {
      if (!rawContact) return;
      const name = personName(rawContact.name);
      const role = text(rawContact.role, 120);
      const email = text(rawContact.email, 140).toLowerCase();
      const linkedinUrl = text(rawContact.linkedinUrl, 240);
      if (!name && !email && !linkedinUrl) return;
      if (
        email &&
        /^(?:privacy|support|help|accessibility|accommodations|press|security|legal|noreply|no-reply|info)@/i.test(
          email,
        )
      ) {
        return;
      }
      const urlKey = profileKey(linkedinUrl);
      const existing = contacts.find(
        (c) =>
          (email && c.email === email) ||
          (urlKey && profileKey(c.linkedinUrl) === urlKey) ||
          (name &&
            c.name.toLowerCase() === name.toLowerCase() &&
            (!email || !c.email) &&
            (!urlKey || !c.linkedinUrl)),
      );
      if (existing) {
        if (!existing.email && email) existing.email = email;
        if (!existing.linkedinUrl && linkedinUrl) existing.linkedinUrl = linkedinUrl;
        return;
      }
      if (contacts.length >= 5) return;
      contacts.push({
        name: name || (email ? email.split('@')[0].replace(/[._-]+/g, ' ') : 'Hiring Team'),
        role: role || 'Recruiting / Hiring Team',
        email,
        linkedinUrl,
        source: rawContact.source || 'job-page',
      });
    };

    if (linkedinPost) {
      if (linkedinPost.author && !linkedinPost.authorIsCompany) {
        addContact({
          name: linkedinPost.author,
          role: linkedinPost.authorHeadline || 'Post author',
          linkedinUrl: linkedinPost.authorUrl,
          source: 'linkedin-post-author',
        });
      }
      const authorParts = linkedinPost.author
        .toLowerCase()
        .split(/\s+/)
        .filter((part) => part.length >= 3);
      for (const email of linkedinPost.emails) {
        const local = email.split('@')[0];
        addContact({
          name:
            !linkedinPost.authorIsCompany && authorParts.some((part) => local.includes(part))
              ? linkedinPost.author
              : '',
          role: 'Recruiting Contact',
          email,
          source: 'linkedin-post-email',
        });
      }
      for (const mention of linkedinPost.mentions) {
        addContact({
          name: mention.name,
          role: 'Mentioned in post',
          linkedinUrl: mention.url,
          source: 'linkedin-post-mention',
        });
      }
    }

    if (linkedinJobPage) {
      const seenAnchors = [];
      for (const root of [
        ...queryAll(doc, '.job-details-people-who-can-help__section'),
        ...queryAll(doc, '.hirer-card__hirer-information'),
        ...queryAll(doc, '.jobs-poster__wrapper'),
      ].slice(0, 8)) {
        for (const anchor of queryAll(root, 'a[href*="/in/"]').slice(0, 8)) {
          if (seenAnchors.includes(anchor)) continue;
          seenAnchors.push(anchor);
          const url = profileUrl(anchor.getAttribute?.('href') || anchor.href || '', pageUrl);
          if (!url) continue;
          const card =
            anchor.closest?.(
              '.hirer-card__hirer-information, .jobs-poster__wrapper, .artdeco-entity-lockup, li',
            ) || root;
          const name =
            personName(
              richText(
                queryOne(
                  card,
                  '.jobs-poster__name, .hirer-card__hirer-name, .artdeco-entity-lockup__title, strong',
                ),
                200,
              ),
            ) ||
            personName(richText(anchor, 200).split('\n')[0]) ||
            personName(anchor.getAttribute?.('aria-label'));
          const headline = text(
            richText(
              queryOne(
                card,
                '.hirer-card__hirer-job-title, .artdeco-entity-lockup__subtitle, .jobs-poster__headline, .linked-area .t-black--light',
              ),
              200,
            ).replace(/\n+/g, ' '),
            100,
          );
          addContact({
            name,
            role: headline ? `Hiring team · ${headline}` : 'Hiring team',
            linkedinUrl: url,
            source: 'linkedin-hiring-team',
          });
        }
      }
    }

    if (
      !linkedinPostMode &&
      posting?.applicationContact &&
      typeof posting.applicationContact === 'object'
    ) {
      addContact({
        name: posting.applicationContact.name,
        role: posting.applicationContact.contactType || 'Application Contact',
        email: posting.applicationContact.email,
        linkedinUrl: posting.applicationContact.url,
        source: 'json-ld',
      });
    }

    for (const selector of linkedinPostMode
      ? []
      : [
          '.hirer-card__hirer-information',
          '.jobs-poster__wrapper',
          '[data-testid="hiring-team-card"]',
          '.recruiter-card',
        ]) {
      let card = null;
      try {
        card = doc.querySelector(selector);
      } catch {
        continue;
      }
      if (!card) continue;
      const link = card.querySelector?.('a[href*="linkedin.com/in/"]');
      const titleEl = card.querySelector?.(
        '.hirer-card__hirer-job-title, .linked-area .t-black--light, p, span',
      );
      addContact({
        name: link?.textContent || card.querySelector?.('strong, h3, h4')?.textContent,
        role: titleEl?.textContent || 'Hiring Team',
        linkedinUrl: link?.href || link?.getAttribute?.('href') || '',
        source: 'hiring-card',
      });
    }

    let anchorScan = 0;
    for (const anchor of linkedinPostMode ? [] : doc.querySelectorAll?.('a[href]') || []) {
      if (anchorScan > 80 || contacts.length >= 5) break;
      anchorScan += 1;
      const rawHref = String(anchor.getAttribute?.('href') || anchor.href || '').trim();
      if (/^mailto:/i.test(rawHref)) {
        const addr = rawHref
          .replace(/^mailto:/i, '')
          .split('?')[0]
          .trim();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
          addContact({
            name: anchor.textContent && !anchor.textContent.includes('@') ? anchor.textContent : '',
            role: 'Recruiting Contact',
            email: addr,
            source: 'mailto',
          });
        }
      } else if (/linkedin\.com\/in\/[a-z0-9_-]+/i.test(rawHref)) {
        let resolvedProfile = rawHref;
        try {
          const parsed = new URL(rawHref, pageUrl);
          parsed.search = '';
          parsed.hash = '';
          resolvedProfile = parsed.toString();
        } catch {
          // Keep rawHref
        }
        addContact({
          name: anchor.textContent,
          role: 'Hiring Contact',
          linkedinUrl: resolvedProfile,
          source: 'linkedin-link',
        });
      }
    }

    return contacts;
  };
  return ns;
}
registerExtractContacts.isPageDep = true;
registerExtractContacts.provides = '__ljExtract.extractJobContacts';
