// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PrompterSurface } from '../PrompterSurface';
import { usePrompterScripts } from '../prompterSession';
import { SCRIPT_TEMPLATES } from './library';
import { TEMPLATES_KEY, type TemplateShelf } from './shelf';

let stored: Record<string, unknown>;
let saves: Array<{ script: Record<string, unknown> }>;
const shelf = () => stored[TEMPLATES_KEY] as TemplateShelf;

beforeEach(() => {
  stored = { captureScriptsV2Migrated: true };
  saves = [];
  localStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async () => ({ ...stored }),
        set: async (values: Record<string, unknown>) => void Object.assign(stored, values),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: {
      sendMessage: vi.fn(async (message: { type: string; script: Record<string, unknown> }) => {
        if (message.type === 'save-prompter-script') saves.push(message);
        return { ok: true };
      }),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness() {
  return <PrompterSurface session={usePrompterScripts()} onClose={() => {}} />;
}

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const draft = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Script or points' });
const choose = async (value: string) => {
  fireEvent.change(screen.getByRole('combobox', { name: 'Prompter script' }), {
    target: { value },
  });
  await settle();
};
const listed = () =>
  within(screen.getByRole('list', { name: 'Script templates' }))
    .getAllByRole('listitem')
    .map((item) => item.querySelector('strong')?.textContent);

async function mount() {
  render(<Harness />);
  await settle();
}

test('the gallery finds a structure by group and by word', async () => {
  await mount();
  await click('All templates');
  expect(listed()).toEqual(SCRIPT_TEMPLATES.map(({ title }) => title));
  await click('Short clips');
  expect(listed().every((title) => title?.startsWith('Short:'))).toBe(true);
  await click('All');
  type('Search script templates', 'guest');
  expect(screen.queryByRole('list', { name: 'Script templates' })).toBeNull();
  type('Search script templates', 'push back');
  expect(listed()).toEqual(['Interview']);
});

test('a template becomes a script and points, and remembers who it is for', async () => {
  await mount();
  await click('Step-by-step tutorial');
  expect(screen.getByRole('group', { name: 'How it reads' }).textContent).toContain('Opening line');
  type('What they will learn', 'sorting a list');
  type('Who it is for', 'nurses who code');
  // Lines to open with appear once the topic is known.
  await click('If sorting a list never made sense to you, give me 8 minutes.');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Opening line').value).toMatch(/^If sorting/);
  expect(screen.getByText(/Still to fill in: What they will have at the end/)).toBeTruthy();
  expect(screen.getByText(/to read out, of 08:00/)).toBeTruthy();
  await click('Speak from points');

  const script = saves.at(-1)!.script;
  expect(script['title']).toBe('Sorting a list');
  expect(script['transcript']).toContain('This is for nurses who code.');
  expect(script['points']).toContain('- For nurses who code');
  expect(document.querySelector('.pt-group.is-active .pt-lead')?.textContent).toMatch(
    /^If sorting a list/,
  );
  expect(shelf().recent).toEqual(['tutorial']);
  expect(shelf().remembered).toEqual({ audience: 'nurses who code' });

  await choose('action:template');
  await click(/^Interview/);
  await click('All templates');
  await click(/^Product demo/);
  expect(screen.getByLabelText<HTMLInputElement>('Who it is for').value).toBe('nurses who code');
});

test('a gap in the preview goes to its field, and a length changes the parts', async () => {
  await mount();
  await click('Step-by-step tutorial');
  fireEvent.click(
    within(screen.getByRole('group', { name: 'How it reads' })).getAllByText('First step')[0]!,
  );
  expect(document.activeElement).toBe(screen.getByLabelText('First step'));
  const preview = () => screen.getByRole('group', { name: 'How it reads' }).textContent;
  expect(preview()).toContain('If it does not work');
  fireEvent.click(screen.getByRole('radio', { name: '90 seconds' }));
  expect(preview()).not.toContain('If it does not work');
  fireEvent.click(screen.getByLabelText('Show the time for each part'));
  expect(preview()).not.toContain('[TIME:');
});

test('editing a template first never loses what was typed', async () => {
  await mount();
  fireEvent.change(draft(), { target: { value: 'My own half-written opening.' } });
  await click('Problem walk-through');
  await click('Edit it first');
  expect(draft().value).toMatch(/^Chapter 1: The problem/);
  await click('Bring it back');
  expect(draft().value).toBe('My own half-written opening.');
  await click('Bring it back');
  expect(draft().value).toMatch(/^Chapter 1: The problem/);
});

test('a script is saved as a template, with the words that change as fields', async () => {
  await mount();
  fireEvent.change(draft(), {
    target: {
      value: 'Chapter 1: Heaps\nHeaps keep the smallest number on top. Use heaps for queues.',
    },
  });
  await click('Read every word');
  await choose('action:save-template');
  type('Name', 'Data structure of the week');
  expect(screen.getByLabelText<HTMLInputElement>('Words in the script').value).toBe('Heaps');
  expect(screen.getByText('Found 3 times.')).toBeTruthy();
  await click('Make a field');
  expect(screen.getByText('Fields: Topic.')).toBeTruthy();
  await click('Save template');
  const [own] = shelf().own;
  expect(own).toMatchObject({ name: 'Data structure of the week', examples: { topic: 'Heaps' } });
  expect(own!.script).toContain('Use {{topic}} for queues.');

  await choose('action:template');
  await click('Yours');
  await click(/^Data structure of the week/);
  expect(screen.getByLabelText<HTMLInputElement>('Topic').placeholder).toBe('Heaps');
  type('Topic', 'Tries');
  await click('Read every word');
  expect(saves.at(-1)!.script['transcript']).toContain('Use Tries for queues.');
});

test('a detail left open becomes a field of the saved template', async () => {
  await mount();
  await click('All templates');
  await click(/^Bug fix/);
  await click('Read every word');
  await choose('action:save-template');
  expect(screen.getByText(/^Fields: Opening line, Who it affected/)).toBeTruthy();
});

test('your template can be starred, edited, deleted and brought back in its place', async () => {
  stored[TEMPLATES_KEY] = {
    own: [
      { id: 'own-1', name: 'First', script: 'One', updatedAt: '' },
      { id: 'own-2', name: 'Second', script: 'Two', updatedAt: '' },
    ],
  };
  await mount();
  await click('All templates');
  await click('Star Second');
  expect(shelf().starred).toEqual(['own-2']);
  await click('Edit Second');
  type('Name', 'Second, better');
  await click('Save template');
  await click('Yours');
  expect(listed()).toEqual(['First', 'Second, better']);
  await click('Delete First');
  expect(listed()).toEqual(['Second, better']);
  await click('Undo');
  expect(listed()).toEqual(['First', 'Second, better']);
  expect(shelf().starred).toEqual(['own-2']);
});

test('edits to your template wait when Escape, Back or Cancel leaves it', async () => {
  stored[TEMPLATES_KEY] = { own: [{ id: 'own-1', name: 'First', script: 'One', updatedAt: '' }] };
  await mount();
  await click('All templates');
  const text = () => screen.getByLabelText<HTMLTextAreaElement>('Script');
  const ways = [
    async () => void fireEvent.keyDown(text(), { key: 'Escape' }),
    () => click('All templates'),
    () => click('Cancel'),
  ];
  for (const [index, leave] of ways.entries()) {
    await click('Edit First');
    fireEvent.change(text(), { target: { value: `One, rewritten ${index}` } });
    await leave();
    await settle();
    expect(screen.getByText(/Your changes to “First” were not saved/)).toBeTruthy();
    await click('Bring them back');
    expect(text().value).toBe(`One, rewritten ${index}`);
    await click('Start over');
    expect(text().value).toBe('One');
    await click('Cancel');
    expect(screen.queryByText(/were not saved/)).toBeNull();
  }
  expect(shelf().own[0]!.script).toBe('One');

  await click('Edit First');
  fireEvent.change(text(), { target: { value: 'One, better' } });
  await click('Cancel');
  await click('Edit First');
  await click('Save template');
  expect(shelf().own[0]!.script).toBe('One, better');
  expect(screen.queryByText(/were not saved/)).toBeNull();
});

test('a template left half made can be finished, from the text box and from the prompter', async () => {
  await mount();
  fireEvent.change(draft(), { target: { value: 'Heaps keep the smallest number on top.' } });
  await click('Save this as a template');
  type('Name', 'Weekly structure');
  type('Words in the script', 'Heaps');
  type('Call it', 'Structure');
  await click('Make a field');
  fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
  await settle();
  expect(draft().value).toBe('Heaps keep the smallest number on top.');
  await click('Bring it back');
  expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Weekly structure');
  await click('Put back Heaps');
  await click('Back');
  // Other text has nothing waiting for it.
  fireEvent.change(draft(), { target: { value: 'Tries store words by letter.' } });
  expect(screen.queryByRole('button', { name: 'Bring it back' })).toBeNull();
  await click('Read every word');

  await choose('action:save-template');
  type('Name', 'Second try');
  await click('Cancel');
  const option = screen.getByRole<HTMLOptionElement>('option', {
    name: 'Finish your unsaved template…',
  });
  await choose(option.value);
  expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Second try');
  await click('Save template');
  expect(shelf().own.map(({ name }) => name)).toEqual(['Second try']);
  expect(screen.getByRole('option', { name: 'Save as a template…' })).toBeTruthy();
});

test('words put back are the ones each place had, and a field name is used once', async () => {
  const script = 'Heaps are quick. Use heaps, not lists.';
  stored[TEMPLATES_KEY] = { own: [{ id: 'own-1', name: 'First', script, updatedAt: '' }] };
  await mount();
  await click('All templates');
  await click('Edit First');
  const text = () => screen.getByLabelText<HTMLTextAreaElement>('Script').value;
  const swap = async (words: string, name: string) => {
    type('Words in the script', words);
    type('Call it', name);
    await click('Make a field');
  };
  await swap('heaps', 'Topic');
  expect(text()).toBe('{{topic}} are quick. Use {{topic}}, not lists.');
  await swap('lists', 'topic');
  expect(screen.getByRole('alert').textContent).toMatch(/already a field called topic/);
  expect(text()).toBe('{{topic}} are quick. Use {{topic}}, not lists.');
  await swap('lists', 'Other');
  await click('Put back heaps');
  expect(text()).toBe('Heaps are quick. Use heaps, not {{other}}.');
  await click('Put back lists');
  expect(text()).toBe(script);
});

test('a template over the limit is refused with the limit, never cut', async () => {
  stored[TEMPLATES_KEY] = { own: [{ id: 'own-1', name: 'First', script: 'One', updatedAt: '' }] };
  await mount();
  await click('All templates');
  await click('Edit First');
  type('Script', 'x'.repeat(60_001));
  await click('Save template');
  expect(screen.getByRole('alert').textContent).toMatch(
    /takes up to 60,000 characters, and this has 60,001/,
  );
  expect(shelf().own[0]!.script).toBe('One');
  type('Script', 'x'.repeat(60_000));
  await click('Save template');
  expect(shelf().own[0]!.script).toHaveLength(60_000);
});

test('a field called constructor opens and fills in like any other', async () => {
  const script = 'First comes the {{constructor}}.';
  stored[TEMPLATES_KEY] = { own: [{ id: 'own-1', name: 'Classes', script, updatedAt: '' }] };
  await mount();
  await click('All templates');
  await click(/^Classes/);
  expect(screen.getByText(/Still to fill in: Constructor\./)).toBeTruthy();
  type('Constructor', 'setup method');
  await click('Read every word');
  expect(saves.at(-1)!.script['transcript']).toBe('First comes the setup method.');
});

test('double-clicking Save template while saving creates only one template', async () => {
  let releaseSet!: () => void;
  const origSet = chrome.storage.local.set;
  chrome.storage.local.set = vi.fn(
    (values: Record<string, unknown>) =>
      new Promise<void>((resolve) => {
        releaseSet = () => {
          Object.assign(stored, values);
          resolve();
        };
      }),
  );
  try {
    await mount();
    fireEvent.change(draft(), { target: { value: 'Heaps keep the smallest value first.' } });
    await click('Save this as a template');
    type('Name', 'Unique template');
    const saveBtn = button('Save template');
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);
    expect(saveBtn.hasAttribute('disabled')).toBe(true);
    expect(saveBtn.textContent).toBe('Saving…');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      releaseSet();
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(shelf().own).toHaveLength(1);
  } finally {
    chrome.storage.local.set = origSet;
  }
});
