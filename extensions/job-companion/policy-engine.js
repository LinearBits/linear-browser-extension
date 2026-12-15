// Reads the backend's policy and credibility rules (policy-rules.js, generated
// from linear-job-oss/backend/jobs/policyrules/rules.json) the way the Go
// package does. extract.js and companion-kit.js carry inlined copies; edit it
// here, then run the build.
export function createPolicyEngine(doc) {
  const flags = typeof doc?.flags === 'string' ? doc.flags : 'i';
  const compile = (pattern, extra = '') => new RegExp(pattern, flags + extra);
  const policy = doc?.policy || {};
  const requirement = policy.negation || {};
  const negationOf = (spec) => {
    if (!spec) return null;
    return {
      before: spec.before ? compile(spec.before) : null,
      after: spec.after ? compile(spec.after) : null,
      window: Number(spec.window ?? requirement.window) || 0,
      stops: String(spec.stopChars ?? requirement.stopChars ?? ''),
    };
  };
  const requirementNegation = negationOf(requirement);
  const negatedBy = {
    sponsorshipYes: negationOf(policy.sponsorshipYesNegation),
  };
  for (const name of Array.isArray(requirement.appliesTo) ? requirement.appliesTo : []) {
    negatedBy[name] = requirementNegation;
  }
  const CATEGORIES = ['sponsorshipNo', 'sponsorshipYes', 'clearance', 'citizenship', 'relocationOffered'];
  const categories = Object.fromEntries(
    CATEGORIES.map((name) => {
      const rules = Array.isArray(policy[name]) ? policy[name] : [];
      return [
        name,
        {
          any: rules.length ? compile(rules.map((rule) => `(?:${rule.pattern})`).join('|'), 'g') : null,
          negation: negatedBy[name] || null,
        },
      ];
    }),
  );
  const precedence = Array.isArray(policy.precedence)
    ? policy.precedence
    : ['sponsorshipNo', 'clearance', 'citizenship', 'sponsorshipYes'];

  // Windows count UTF-8 bytes and keep whole characters, like the Go reader.
  const utf8Size = (code) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);
  const windowBefore = (text, start, limit) => {
    let from = start;
    let bytes = 0;
    while (from > 0) {
      const unit = text.charCodeAt(from - 1);
      const pair =
        unit >= 0xdc00 && unit <= 0xdfff && from > 1 && (text.charCodeAt(from - 2) & 0xfc00) === 0xd800;
      const size = pair ? 4 : utf8Size(unit);
      if (bytes + size > limit) break;
      bytes += size;
      from -= pair ? 2 : 1;
    }
    return text.slice(from, start);
  };
  const windowAfter = (text, end, limit) => {
    let to = end;
    let bytes = 0;
    while (to < text.length) {
      const code = text.codePointAt(to);
      const size = utf8Size(code);
      if (bytes + size > limit) break;
      bytes += size;
      to += code > 0xffff ? 2 : 1;
    }
    return text.slice(end, to);
  };
  const negates = (negation, text, start, end) => {
    let before = windowBefore(text, start, negation.window);
    let after = windowAfter(text, end, negation.window);
    for (let index = before.length - 1; index >= 0; index -= 1) {
      if (negation.stops.includes(before[index])) {
        before = before.slice(index + 1);
        break;
      }
    }
    for (let index = 0; index < after.length; index += 1) {
      if (negation.stops.includes(after[index])) {
        after = after.slice(0, index);
        break;
      }
    }
    return Boolean(negation.before?.test(before) || negation.after?.test(after));
  };
  const firstMatch = (name, text) => {
    const category = categories[name];
    if (!category?.any) return '';
    for (const match of text.matchAll(category.any)) {
      const end = match.index + match[0].length;
      if (!category.negation || !negates(category.negation, text, match.index, end)) return match[0];
    }
    return '';
  };

  // What posting text says about work authorization: each category's first
  // standing match, and sponsorship decided by the rules' precedence.
  function classifyPolicy(value) {
    const text = String(value || '');
    const matches = Object.fromEntries(CATEGORIES.map((name) => [name, firstMatch(name, text)]));
    const decided = precedence.find((name) => matches[name]);
    return {
      matches,
      sponsorshipNo: Boolean(matches.sponsorshipNo),
      sponsorshipYes: Boolean(matches.sponsorshipYes),
      clearance: Boolean(matches.clearance),
      citizenship: Boolean(matches.citizenship),
      relocationOffered: Boolean(matches.relocationOffered),
      sponsorship: !decided ? '' : decided === 'sponsorshipYes' ? 'yes' : 'no',
    };
  }

  const healthDoc = doc?.health || {};
  const headChars = Number(healthDoc.headChars) || 600;
  const healthRules = (Array.isArray(healthDoc.rules) ? healthDoc.rules : []).map((rule) => ({
    ...rule,
    re: rule.pattern ? compile(rule.pattern) : null,
  }));
  const head = (value) => Array.from(String(value || '')).slice(0, headChars).join('');

  // The posting-health table, in table order. `head` replaces the default
  // head-of-description text for head-scoped rules.
  function healthFlags(input = {}) {
    const description = String(input.description || '').trim();
    const fullText = input.fullText === true;
    const flagged = [];
    for (const rule of healthRules) {
      if (rule.fullTextOnly && !fullText) continue;
      let hit = false;
      if (rule.scope === 'pay') hit = input.payDisclosed !== true && description !== '';
      else if (rule.scope === 'head') hit = rule.re.test(typeof input.head === 'string' ? input.head : head(description));
      else if (rule.scope === 'company') hit = rule.re.test(`${input.company || ''} ${description}`);
      else hit = Boolean(rule.re?.test(description));
      if (!hit && rule.thinBelowWords > 0 && fullText && description) {
        hit = description.split(/\s+/).filter(Boolean).length < rule.thinBelowWords;
      }
      if (hit) {
        flagged.push({ code: rule.code, severity: rule.severity, weight: rule.weight, label: rule.label });
      }
    }
    return flagged;
  }

  const scamDoc = doc?.scam || {};
  const sentenceSplit = new RegExp(scamDoc.sentenceSplit || '(?:[.!?](?:\\s|$)|\\n)+');
  const scamWarning = scamDoc.skipSentencesMatching ? compile(scamDoc.skipSentencesMatching) : null;
  const scamRules = (Array.isArray(scamDoc.rules) ? scamDoc.rules : []).map((rule) => ({
    ...rule,
    re: compile(rule.pattern),
    unlessRe: rule.unless ? compile(rule.unless) : null,
  }));

  // The scam table, sentence by sentence, skipping sentences that warn about
  // scams; each flag carries the sentence that raised it.
  function scamFlags(value) {
    const sentences = String(value || '')
      .split(sentenceSplit)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence && !scamWarning?.test(sentence));
    const flagged = [];
    for (const rule of scamRules) {
      const evidence = sentences.find(
        (sentence) => rule.re.test(sentence) && !rule.unlessRe?.test(sentence),
      );
      if (evidence) {
        flagged.push({ code: rule.code, weight: rule.weight, label: rule.label, advice: rule.advice, evidence });
      }
    }
    return flagged;
  }

  return { classifyPolicy, healthFlags, scamFlags, head };
}
