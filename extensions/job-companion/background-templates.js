// Templates: the person's own, which ready ones they starred or used, the two
// right-click entries, and typing a finished text into the page. All of it stays
// in this browser. A value that is missing is marked in the text and named in a
// note, so it never goes out unnoticed.
import { isRecord } from './background-helpers.js';

export const SNIPPETS_KEY = 'linearJobSnippetsV1';
export const TEMPLATES_KEY = 'linearJobTemplatesV1';
export const SNIPPET_MENU = 'linear-job-snippet';
export const SAVE_TEMPLATE_MENU = 'linear-job-template-save';
const MAX_MENU_SNIPPETS = 12;
const NO_ACCESS = /cannot access|cannot be scripted|host permission|permission to access/i;

/**
 * Puts text where the cursor is, in a way page frameworks notice. Runs in the page.
 * A box with a limit the text would pass is left alone, and says what it takes.
 */
export function insertTextAtCursor(text) {
  const active = (root) => {
    let node = root.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    return node;
  };
  const field = active(document);
  if (!field) return false;
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    if (field.readOnly || field.disabled) return false;
    const proto =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const next = field.value.slice(0, start) + text + field.value.slice(end);
    if (field.maxLength > 0 && next.length > field.maxLength) {
      return { max: field.maxLength, length: next.length };
    }
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, next);
    try {
      field.setSelectionRange(start + text.length, start + text.length);
    } catch {
      // Some input types have no selection.
    }
    field.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
    );
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  if (field.isContentEditable) {
    field.focus();
    return document.execCommand('insertText', false, text);
  }
  return false;
}

/** Whether the cursor is in a text box and what the box takes. It never reads what is in it. */
export function readTextField() {
  let field = document.activeElement;
  while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
  if (field instanceof HTMLIFrameElement) return { inFrame: true };
  const typed =
    field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement && /^(?:text|search|url|email|tel|)$/.test(field.type));
  if (typed && !field.readOnly && !field.disabled) {
    const picked = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
    return {
      editable: true,
      max: field.maxLength > 0 ? field.maxLength : 0,
      used: field.value.length - picked,
    };
  }
  return { editable: Boolean(field?.isContentEditable), max: 0, used: 0 };
}

/** The selected text with its line breaks, which the menu's own copy leaves out. */
export function readSelectedText() {
  const field = document.activeElement;
  const picked =
    typeof field?.selectionStart === 'number' && field.selectionEnd > field.selectionStart
      ? field.value.slice(field.selectionStart, field.selectionEnd)
      : '';
  return picked || String(globalThis.getSelection?.() || '');
}

export function createTemplates(deps) {
  const {
    extensionApi,
    companionKit: kit,
    read,
    change,
    readPageJob,
    readBootstrapCache,
    getActiveTab,
  } = deps;
  const own = (stored) =>
    kit.normalizeSnippets(Array.isArray(stored) ? stored : kit.DEFAULT_SNIPPETS);
  const readSnippets = async () => own(await read(SNIPPETS_KEY));
  const readShelf = async () => kit.normalizeShelf(await read(TEMPLATES_KEY));

  async function saveSnippets({ snippets }) {
    const next = await change(SNIPPETS_KEY, () => kit.normalizeSnippets(snippets));
    setupMenus();
    return { snippets: next };
  }

  async function setShelf({ star, used, remembered }) {
    const templates = await change(TEMPLATES_KEY, (stored) =>
      kit.changeShelf(stored, { star, used, remembered }),
    );
    if (star) setupMenus();
    return { templates };
  }

  /** What the right-click menu offers: starred ones first, then the person's own. */
  async function menuTemplates() {
    const [mine, shelf] = await Promise.all([readSnippets(), readShelf()]);
    const all = [...mine, ...kit.templateLibrary()];
    const starred = shelf.starred.map((id) => all.find((item) => item.id === id)).filter(Boolean);
    return [...new Set([...starred, ...mine])].slice(0, MAX_MENU_SNIPPETS);
  }

  const forget = () => void extensionApi.runtime?.lastError;

  /** Right-click in any text box: one entry for each template. */
  function setupMenus() {
    const menus = extensionApi.contextMenus;
    if (!menus?.create) return;
    menuTemplates()
      .then((items) => {
        menus.remove?.(SNIPPET_MENU, () => {
          forget();
          if (!items.length) return;
          menus.create(
            { id: SNIPPET_MENU, title: 'Insert a template', contexts: ['editable'] },
            forget,
          );
          for (const item of items) {
            menus.create(
              {
                id: `${SNIPPET_MENU}:${item.id}`,
                parentId: SNIPPET_MENU,
                title: item.name || item.title,
                contexts: ['editable'],
              },
              forget,
            );
          }
        });
      })
      .catch(() => {});
  }

  async function pageContext(tab) {
    const [job, bootstrap] = await Promise.all([
      readPageJob(tab.id, tab.url).catch(() => null),
      readBootstrapCache().catch(() => null),
    ]);
    return kit.templateContext(job, bootstrap?.profileSummary);
  }

  const inPage = async (target, func, args = []) =>
    (await extensionApi.scripting.executeScript({ target, func, args }))?.[0]?.result;
  const tooLong = ({ max, length }) =>
    `This box takes ${max.toLocaleString()} characters and the text would make ${length.toLocaleString()}. Nothing was typed.`;

  async function insertFromMenu(id, target, tab) {
    const [mine, shelf] = await Promise.all([readSnippets(), readShelf()]);
    const saved = mine.find((item) => item.id === id);
    const template = saved
      ? kit.asTemplate(saved)
      : kit.templateLibrary().find((item) => item.id === id);
    if (!template) return true;
    const variables = kit.templateVariables(template);
    const values = kit.resolveTemplateValues({
      variables,
      context: await pageContext(tab),
      remembered: shelf.remembered,
    });
    const { text, missing } = kit.fillTemplate(template.text, kit.plainValues(values), {
      variables,
    });
    const done = await inPage(target, insertTextAtCursor, [text.trim()]);
    if (done?.max) return tooLong(done);
    if (!done) return 'Click into a text box, then choose the template again.';
    await setShelf({ used: template.id });
    return missing.length
      ? `Fill in the parts in [[ ]] before you send it: ${missing.join(', ')}.`
      : true;
  }

  /** Selected words become a template, with this job's own names turned into variables. */
  async function saveSelection(info, target, tab) {
    const picked = await inPage(target, readSelectedText).catch(() => '');
    const text = String(picked || info.selectionText || '')
      .replace(/\r\n?/g, '\n')
      .trim();
    if (!text) return 'Select some text first.';
    const length = kit.charCount(text);
    if (length > kit.MAX_SNIPPET_TEXT) {
      return `That is ${length.toLocaleString()} characters. A template takes up to ${kit.MAX_SNIPPET_TEXT.toLocaleString()}.`;
    }
    const { company, role, contactName, contact, myName } = await pageContext(tab);
    const found = kit
      .suggestTemplateVariables(text, { company, role, contactName, contact, myName })
      .filter(({ source }) => source === 'known')
      .map((item) => ({ ...item, label: kit.variableLabel(item.key, item.label) }));
    // Names turned into fields can make the text longer than a template takes.
    const filled = kit.templatizeText(text, found);
    const fits = kit.charCount(filled.text) <= kit.MAX_SNIPPET_TEXT;
    const made = fits ? filled : { text, variables: [] };
    let full = false;
    await change(SNIPPETS_KEY, (stored) => {
      const items = own(stored);
      full = items.length >= kit.MAX_SNIPPETS;
      if (full) return items;
      const id = `mine-${Date.now().toString(36)}`;
      const variables = made.variables.map((item) => ({ ...item, was: item.placeholder }));
      return kit.normalizeSnippets([
        { id, name: kit.templateName(text), text: made.text, variables },
        ...items,
      ]);
    });
    if (full) return `You have ${kit.MAX_SNIPPETS} templates, which is the most. Delete one first.`;
    setupMenus();
    const words = fits ? found.map(({ label }) => label.toLowerCase()) : [];
    return words.length
      ? `Saved to Templates. It fills in the ${words.join(', ')} next time.`
      : 'Saved to Templates, in the Tools tab.';
  }

  /** True when the click was for a template, or the words to show when there is something to say. */
  async function handleMenuClicked(info, tab) {
    const id = String(info?.menuItemId || '');
    if (!tab?.id) return false;
    const target = {
      tabId: tab.id,
      ...(Number.isInteger(info?.frameId) ? { frameIds: [info.frameId] } : {}),
    };
    if (id === SAVE_TEMPLATE_MENU) return saveSelection(info, target, tab);
    if (!id.startsWith(`${SNIPPET_MENU}:`)) return false;
    return insertFromMenu(id.slice(SNIPPET_MENU.length + 1), target, tab);
  }

  /** The frame whose text box the person clicked, when it can be told apart. */
  async function findField() {
    const { id: tabId, url } = await getActiveTab();
    let main;
    try {
      [main] = await extensionApi.scripting.executeScript({
        target: { tabId },
        func: readTextField,
      });
    } catch (error) {
      // Clicking inside the side panel does not open a newly visited site to extensions.
      if (/^https?:/i.test(url || '') && NO_ACCESS.test(error?.message)) return { noAccess: true };
      throw error;
    }
    if (!main?.result?.inFrame) return { target: { tabId }, field: main?.result };
    const frames = await extensionApi.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: readTextField,
    });
    const [frame, ...others] = frames.filter(({ result }) => result?.editable);
    if (!frame || others.length) return { target: { tabId }, field: null };
    return { target: { tabId, frameIds: [frame.frameId] }, field: frame.result };
  }

  async function readField() {
    const found = await findField().catch(() => null);
    if (found?.noAccess) return { field: null, noAccess: true };
    return { field: isRecord(found?.field) && found.field.editable ? found.field : null };
  }

  async function insertText({ text }) {
    const words = String(text || '').trim();
    if (!words) throw new Error('There is no text to insert.');
    if (/\[\[|\{\{/.test(words)) throw new Error('Fill in the parts in [[ ]] first.');
    const found = await findField().catch(() => null);
    const done = found?.field?.editable
      ? await inPage(found.target, insertTextAtCursor, [words]).catch(() => false)
      : false;
    if (done?.max) throw new Error(tooLong(done));
    return { inserted: Boolean(done), ...(found?.noAccess ? { noAccess: true } : {}) };
  }

  return {
    actions: {
      'tools:saveSnippets': saveSnippets,
      'tools:setShelf': setShelf,
      'tools:readField': readField,
      'tools:insertText': insertText,
    },
    cleaners: { [SNIPPETS_KEY]: kit.normalizeSnippets, [TEMPLATES_KEY]: kit.normalizeShelf },
    handleMenuClicked,
    readShelf,
    readSnippets,
    setupMenus,
  };
}
