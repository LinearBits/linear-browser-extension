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
  type('Length', '90');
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
