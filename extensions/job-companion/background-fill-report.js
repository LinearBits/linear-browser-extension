import { boundedText, bytesToBase64, isRecord } from './background-helpers.js';
import { executeScriptWithDeps } from './page-deps.js';
import { questionKinds } from './field-engine.js';

const FILL_REPORT_KEY = 'companion:fillReport';
const { EEO_QUESTION } = questionKinds();
const LIBRARY_SOURCE = /library|vault/i;
const PAGE_CHANGED = 'The application page changed. Run autofill or a preview again.';

const sameOrigin = (left, right) => {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
};

// The fill report behind the popup's "Finish this form" panel, and the
// document-bound actions it offers.
export function createFillReports(deps) {
  const {
    extensionApi,
    getActiveTab,
    fillFormFromVault,
    previewAutofill,
    downloadResumeFile,
    suggestFieldAnswer,
    saveLibraryAnswer,
  } = deps;
  const fillReports = new Map();

  // The fill report of the last fill or preview in each tab: what is still
  // empty, per document, plus answers filled from the "Finish this form" panel.
  async function readFillReport(tabId) {
    if (fillReports.has(tabId)) return fillReports.get(tabId);
    const key = `${FILL_REPORT_KEY}:${tabId}`;
    const stored = await Promise.resolve(extensionApi.storage?.session?.get?.(key)).catch(
      () => null,
    );
    const report = isRecord(stored?.[key]) ? stored[key] : null;
    if (report) fillReports.set(tabId, report);
    return report;
  }

  async function writeFillReport(report) {
    fillReports.set(report.tabId, report);
    const key = `${FILL_REPORT_KEY}:${report.tabId}`;
    await Promise.resolve(extensionApi.storage?.session?.set?.({ [key]: report })).catch(() => {});
    try {
      await Promise.resolve(
        extensionApi.runtime?.sendMessage?.({
          action: 'companion:fillReport',
          tabId: report.tabId,
          report,
        }),
      ).catch(() => {});
    } catch {
      // No popup is listening.
    }
    return report;
  }

  // Replaces the documents these results came from and keeps the rest.
  async function mergeFillReport(tab, results) {
    if (!tab?.id || !tab.url) return null;
    const previous = await readFillReport(tab.id);
    const report =
      previous && previous.tabUrl === tab.url
        ? { ...previous, documents: [...previous.documents], remaining: [...previous.remaining] }
        : {
            tabId: tab.id,
            tabUrl: tab.url,
            provider: null,
            documents: [],
            remaining: [],
            answered: [],
          };
    // Manual attach targets the document this fill or preview worked on most.
    let busiest = -1;
    for (const entry of Array.isArray(results) ? results : []) {
      const res = entry?.result;
      if (!isRecord(res) || !entry.documentId || typeof res.pageUrl !== 'string') continue;
      report.provider ||= res.provider || null;
      replaceDocument(report, entry.documentId, res.pageUrl, res.remaining, entry.frameId);
      const weight =
        (Array.isArray(res.preview) ? res.preview.length : 0) +
        (Array.isArray(res.remaining) ? res.remaining.length : 0);
      if (weight > busiest) {
        busiest = weight;
        report.activeDocumentId = entry.documentId;
      }
    }
    report.updatedAt = Date.now();
    return writeFillReport(report);
  }

  function replaceDocument(report, documentId, pageUrl, remaining, frameId = 0) {
    report.documents = report.documents.filter((doc) => doc.documentId !== documentId);
    report.documents.push({ documentId, pageUrl, frameId: Number(frameId) || 0 });
    report.remaining = report.remaining.filter((item) => item.documentId !== documentId);
    for (const item of Array.isArray(remaining) ? remaining.slice(0, 60) : []) {
      if (!isRecord(item) || !item.key) continue;
      const label = boundedText(item.label, 200);
      const kind = ['question', 'file', 'consent', 'eeo'].includes(item.kind)
        ? item.kind
        : 'question';
      report.remaining.push({
        key: boundedText(item.key, 200),
        label,
        kind: kind === 'question' && EEO_QUESTION.test(label) ? 'eeo' : kind,
        type: boundedText(item.type, 30),
        required: item.required === true,
        options: Array.isArray(item.options)
          ? item.options.slice(0, 30).map((option) => boundedText(option, 160))
          : [],
        role: item.role ? boundedText(item.role, 20) : undefined,
        accept: item.accept ? boundedText(item.accept, 120) : undefined,
        documentId,
        pageUrl,
      });
    }
  }

  async function probeSuccess(tabId) {
    const results = await executeScriptWithDeps(extensionApi.scripting, {
      target: { tabId, allFrames: true },
      func: fillFormFromVault,
      args: [{ probeSuccess: true }],
    }).catch(() => []);
    return (Array.isArray(results) ? results : []).some((entry) => entry?.result?.success === true);
  }

  const savable = (report) =>
    (report?.answered || []).filter(
      (item) =>
        !item.saved &&
        !LIBRARY_SOURCE.test(item.source || '') &&
        !EEO_QUESTION.test(item.question || ''),
    );

  async function suggestionsFor(report, message) {
    const job = isRecord(message.job) ? message.job : {};
    const items = report.remaining
      .filter(
        (item) =>
          item.kind === 'question' &&
          (item.required || message.all === true) &&
          !EEO_QUESTION.test(item.label),
      )
      .slice(0, 12);
    const suggestions = [];
    for (let index = 0; index < items.length; index += 3) {
      const batch = await Promise.all(
        items.slice(index, index + 3).map(async (item) => {
          let res = await suggestFieldAnswer({
            question: item.label,
            type: item.type,
            options: item.options,
            job,
          }).catch(() => null);
          if (EEO_QUESTION.test(res?.matchedQuestion || '')) res = null;
          return {
            key: item.key,
            documentId: item.documentId,
            pageUrl: item.pageUrl,
            label: item.label,
            type: item.type,
            options: item.options,
            answer: boundedText(res?.answer, 4000),
            source: boundedText(res?.answer ? res.source : 'none', 40) || 'none',
            matchedQuestion: boundedText(res?.matchedQuestion, 400),
          };
        }),
      );
      suggestions.push(...batch);
    }
    return suggestions;
  }

  // The "Finish this form" panel. Every page command runs in the document the
  // report came from and only while that document still shows the same URL.
  async function runFormAssist(message = {}) {
    const op = String(message.op || '');
    const tab = await getActiveTab();
    if (op === 'report') {
      if (message.refresh === true) {
        const preview = await previewAutofill().catch(() => null);
        if (preview) return { report: preview.report };
      }
      const report = await readFillReport(tab.id);
      if (report && report.tabUrl === tab.url) return { report };
      // The page moved on (often to a confirmation): keep answers that can still be saved.
      if (report && sameOrigin(report.tabUrl, tab.url) && savable(report).length) {
        return { report: { ...report, documents: [], remaining: [] } };
      }
      return { report: null };
    }
    const report = await readFillReport(tab.id);
    if (op === 'success' || op === 'saveAnswers') {
      if (!report || !sameOrigin(report.tabUrl, tab.url)) return { success: false, saved: 0 };
      const success = await probeSuccess(tab.id);
      if (op === 'success') return { success, savable: savable(report).length };
      if (!success) throw new Error('Answers are saved once the page confirms your application.');
      let saved = 0;
      const refused = { tooLong: 0, unfinished: 0 };
      for (const item of savable(report)) {
        try {
          await saveLibraryAnswer({
            question: item.question,
            answer: item.answer,
            category: 'screening',
          });
          item.saved = true;
          saved += 1;
        } catch (error) {
          // Left unsaved; the button offers it again.
          if (error?.code === 'answer_too_long') refused.tooLong += 1;
          if (error?.code === 'answer_unfinished') refused.unfinished += 1;
        }
      }
      await writeFillReport(report);
      return { saved, refused, report };
    }
    if (!report || report.tabUrl !== tab.url) throw new Error(PAGE_CHANGED);
    if (op === 'suggest') return { suggestions: await suggestionsFor(report, message) };
    const run = async (doc, command) => {
      const [entry] = await executeScriptWithDeps(extensionApi.scripting, {
        target: { tabId: tab.id, documentIds: [doc.documentId] },
        func: fillFormFromVault,
        args: [{ ...command, expectedPageUrl: doc.pageUrl }],
      });
      if (!isRecord(entry?.result)) throw new Error(PAGE_CHANGED);
      return entry.result;
    };
    const documentOf = (documentId, pageUrl) => {
      const doc = report.documents.find((item) => item.documentId === documentId);
      if (!doc || (pageUrl && doc.pageUrl !== pageUrl)) throw new Error(PAGE_CHANGED);
      return doc;
    };
    if (op === 'focus') {
      const doc = documentOf(message.documentId, message.pageUrl);
      report.activeDocumentId = doc.documentId;
      await writeFillReport(report);
      const res = await run(doc, { focusFieldKey: boundedText(message.key, 200) });
      return { focused: res.focused === true };
    }
    if (op === 'attach') {
      // One document: the slot the person picked, or the one they are working in.
      const doc = message.documentId
        ? documentOf(message.documentId, message.pageUrl)
        : report.documents.find((item) => item.documentId === report.activeDocumentId);
      const key = boundedText(message.key, 200);
      const slots = doc
        ? report.remaining.filter(
            (item) =>
              item.documentId === doc.documentId &&
              item.kind === 'file' &&
              (key ? item.key === key : item.role === 'resume' || item.role === 'cover'),
          )
        : [];
      if (!slots.length) throw new Error('This form has no empty résumé or cover letter upload.');
      const files = [];
      const resumeId = boundedText(message.resumeId, 170);
      if (resumeId && (key || slots.some((item) => item.role === 'resume'))) {
        const acceptHint = slots
          .map((item) => String(item.accept || '').toLowerCase())
          .filter(Boolean)
          .join(',');
        const wantsDocx =
          acceptHint &&
          /(?:^|[\s,])\.?docx?\b|wordprocessingml|msword/i.test(acceptHint) &&
          !/(?:^|[\s,])\.?pdf\b|application\/pdf/i.test(acceptHint);
        const file = await downloadResumeFile(resumeId, wantsDocx ? 'docx' : 'pdf');
        files.push({
          role: 'resume',
          name: file.filename || (wantsDocx ? 'Resume.docx' : 'Resume.pdf'),
          type:
            file.mimeType ||
            (wantsDocx
              ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : 'application/pdf'),
          base64: file.base64,
        });
      }
      const cover = key ? '' : boundedText(message.coverLetter, 20000);
      if (cover && slots.some((item) => item.role === 'cover')) {
        files.push({
          role: 'cover',
          name: 'Cover_Letter.txt',
          type: 'text/plain',
          base64: bytesToBase64(new TextEncoder().encode(cover)),
        });
      }
      if (!files.length) throw new Error('Choose a résumé first.');
      const res = await run(doc, { attachFiles: files, ...(key ? { attachFieldKey: key } : {}) });
      report.activeDocumentId = doc.documentId;
      replaceDocument(report, doc.documentId, doc.pageUrl, res.remaining, doc.frameId);
      await writeFillReport(report);
      const fields = (Array.isArray(res.fields) ? res.fields : []).map((item) => ({
        role: boundedText(item?.role, 20),
        label: boundedText(item?.label, 200),
      }));
      return { attached: fields.map((item) => item.role), fields, report };
    }
    if (op === 'answer') {
      const byDocument = new Map();
      for (const item of Array.isArray(message.answers) ? message.answers.slice(0, 40) : []) {
        if (!isRecord(item) || !item.key || !String(item.answer || '').trim()) continue;
        const doc = documentOf(item.documentId, item.pageUrl);
        const entry = report.remaining.find(
          (field) => field.documentId === doc.documentId && field.key === item.key,
        );
        // Demographic and consent answers stay the person's, whatever drafted them.
        if (!entry || entry.kind !== 'question' || EEO_QUESTION.test(entry.label)) continue;
        if (!byDocument.has(doc)) byDocument.set(doc, []);
        byDocument.get(doc).push(item);
      }
      let count = 0;
      const results = [];
      for (const [doc, items] of byDocument) {
        const res = await run(doc, {
          fieldAnswers: items.map((item) => ({
            key: boundedText(item.key, 200),
            answer: boundedText(item.answer, 4000),
          })),
        });
        for (const result of Array.isArray(res.results) ? res.results : []) {
          results.push(result);
          if (result.status !== 'filled') continue;
          count += 1;
          const item = items.find((entry) => entry.key === result.key);
          const question = report.remaining.find(
            (entry) => entry.documentId === doc.documentId && entry.key === result.key,
          )?.label;
          if (!item || !question) continue;
          report.answered = (report.answered || []).filter((entry) => entry.question !== question);
          report.answered.push({
            question,
            answer: boundedText(item.answer, 4000),
            source: boundedText(item.source || 'edited', 40),
          });
        }
        replaceDocument(report, doc.documentId, doc.pageUrl, res.remaining, doc.frameId);
      }
      await writeFillReport(report);
      return { count, results, report };
    }
    throw new Error('Unknown form action.');
  }

  return { readFillReport, writeFillReport, mergeFillReport, runFormAssist };
}
