// Job page, feed card, and recruiter lead extraction entrypoints.
// Pure helpers live in modular pageDep registrars injected ahead of each
// scripting entrypoint by executeScriptWithDeps (and bootstrapped at ESM
// import time for direct Node/unit-test execution).
import { bootstrapPageDeps } from './page-deps.js';
import { policyRulesDocument } from './policy-rules.js';
import {
  canonicalizeJobUrl,
  detectAts,
  deriveAtsIdentity,
  fingerprintJob,
  preferEmbeddedJob,
  registerExtractUrl,
} from './extract-url.js';
import { registerExtractPolicy } from './extract-policy.js';
import { registerExtractParsers } from './extract-parsers.js';
import { registerExtractDetails } from './extract-details.js';
import { registerExtractLinkedInPost } from './extract-linkedin-post.js';
import { registerExtractJobDom } from './extract-job-dom.js';
import { registerExtractInsights } from './extract-insights.js';
import { registerExtractContacts } from './extract-contacts.js';
import { registerExtractFeed } from './extract-feed.js';

export { canonicalizeJobUrl, detectAts, deriveAtsIdentity, fingerprintJob, preferEmbeddedJob };

export function extractJobPage(href, suppliedDocument) {
  const ns = globalThis.__ljExtract || {};
  const doc = suppliedDocument || document;
  const pageUrl = href || (typeof location !== 'undefined' ? location.href : '');
  const core = ns.extractJobCore({ doc, pageUrl });
  const insights = ns.extractJobInsights(core);
  const contacts = ns.extractJobContacts(core);

  const {
    linkedinPostMode,
    posting,
    linkedinPost,
    postPermalink,
    canonicalUrl,
    ats,
    externalId,
    applyUrl,
    advertisedIdentities,
    aggregatorPreferred,
    postJobCardPreferred,
    title,
    company,
    linkedinMeta,
    locationValue,
    description,
    embeddedAtsOrigins,
  } = core;

  return {
    url: pageUrl,
    canonicalUrl,
    fingerprint: insights.fingerprint,
    ats,
    externalId,
    title: insights.resolvedTitle,
    company,
    location: locationValue,
    description,
    employmentType: ns.text(posting?.employmentType, 200) || insights.normalizedEmploymentType,
    contractType: insights.contractType,
    salary: insights.salaryText,
    datePosted: insights.datePostedValue || ns.text(posting?.datePosted, 100),
    validThrough: ns.text(posting?.validThrough, 100),
    companyUrl: insights.companyUrl,
    contacts,
    snapshotMarkdown: insights.snapshotMarkdown,
    insights: {
      employmentTypes: insights.employmentTypes,
      normalizedEmploymentType: insights.normalizedEmploymentType,
      contractType: insights.contractType,
      workplaceType: insights.workplaceType,
      salary: insights.salaryInsight,
      validThrough: insights.validThroughInsight,
      seniority: insights.seniority,
      skills: insights.topSkills,
      completeness: insights.completeness,
      readingTime: insights.readingTime,
      complexity: insights.complexity,
      companyDomain: insights.companyDomain,
      postingHealth: insights.postingHealth,
      policySignals: insights.policySignals,
      applicants: linkedinMeta.applicants,
      signals: insights.signals.slice(0, 8),
    },
    post: linkedinPost
      ? {
          kind: 'linkedin-post',
          url: linkedinPost.urn
            ? `https://www.linkedin.com/feed/update/${linkedinPost.urn}`
            : postPermalink || canonicalUrl,
          urn: linkedinPost.urn,
          author: linkedinPost.author,
          authorHeadline: linkedinPost.authorHeadline,
          authorUrl: linkedinPost.authorUrl,
          postedAgo: linkedinPost.postedAgo,
          text: linkedinPost.text.slice(0, 4000),
          roles: linkedinPost.roles,
          links: linkedinPost.links,
          hashtags: linkedinPost.hashtags,
          hiringSignals: linkedinPost.hiringSignals,
          hiring: linkedinPost.hiring,
        }
      : null,
    applyUrl,
    source: (() => {
      if (linkedinPost) return 'LinkedIn post';
      try {
        return new URL(canonicalUrl).hostname;
      } catch {
        return '';
      }
    })(),
    embeddedAtsOrigins: embeddedAtsOrigins.slice(0, 5),
    detectedAt: new Date().toISOString(),
    detection: {
      method: insights.method,
      confidence: linkedinPostMode
        ? !linkedinPost
          ? 0.2
          : !linkedinPost.hiring
            ? linkedinPost.hiringSignals.length
              ? 0.35
              : 0.3
            : aggregatorPreferred || postJobCardPreferred || advertisedIdentities.length > 0
              ? title && company
                ? 0.88
                : 0.82
              : title && company
                ? 0.72
                : title
                  ? 0.6
                  : 0.5
        : posting
          ? 0.98
          : title && company
            ? 0.86
            : title
              ? 0.68
              : 0.4,
    },
  };
}

extractJobPage.pageDeps = [
  registerExtractUrl,
  { func: registerExtractPolicy, args: [policyRulesDocument()] },
  registerExtractParsers,
  registerExtractDetails,
  registerExtractLinkedInPost,
  registerExtractJobDom,
  registerExtractInsights,
  registerExtractContacts,
];

export function extractFeedJobCards(href, suppliedDocument) {
  return (globalThis.__ljExtract || {}).extractFeedJobCards(href, suppliedDocument);
}
extractFeedJobCards.pageDeps = [registerExtractFeed];

export function extractPersonLead(href, suppliedDocument) {
  return (globalThis.__ljExtract || {}).extractPersonLead(href, suppliedDocument);
}
extractPersonLead.pageDeps = [registerExtractFeed];

bootstrapPageDeps([...extractJobPage.pageDeps, registerExtractFeed]);
