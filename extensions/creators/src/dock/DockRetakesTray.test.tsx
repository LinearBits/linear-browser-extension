// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { DockRetakesTray } from './DockLayoutAndSessionTrays';
import type { RetakeMarker } from './dockPrimitives';

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

test('marker counts filter the tray without changing which take is removed or copied', () => {
  const retakes: RetakeMarker[] = [
    { id: 3, time: '00:03', type: 'retake', label: 'First edit' },
    { id: 2, time: '00:02', type: 'good', label: 'Clean run' },
    { id: 1, time: '00:01', type: 'retake', label: 'Opening' },
  ];
  const props = {
    retakes,
    setRetakes: vi.fn(),
    removedRetakes: null,
    setRemovedRetakes: vi.fn(),
    addRetake: vi.fn(),
    copyChapters: vi.fn(),
    copyCsv: vi.fn(),
    clearRetakes: vi.fn(),
  };
  const { rerender } = render(<DockRetakesTray {...props} />);
  const group = within(screen.getByRole('group', { name: 'Filter session markers' }));
  const list = within(screen.getByRole('group', { name: 'Visible markers' }));
  expect(group.getByRole('button', { name: 'All 3', pressed: true })).toBeTruthy();
  expect(group.getByRole('button', { name: 'Retakes 2' })).toBeTruthy();
  fireEvent.click(group.getByRole('button', { name: 'Good takes 1' }));
  expect(list.getByText('Clean run')).toBeTruthy();
  expect(list.queryByText('Opening')).toBeNull();
  expect(props.setRetakes).not.toHaveBeenCalled();
  expect(screen.getByText('Copy and clear affect all markers.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Copy CSV' }));
  expect(props.copyCsv).toHaveBeenCalledOnce();
  const remove = list.getByRole('button', { name: 'Remove marker at 00:02' });
  expect(document.getElementById(remove.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Clean run',
  );
  remove.focus();
  fireEvent.click(remove);
  expect(props.setRemovedRetakes).toHaveBeenCalledWith([retakes[1]]);
  expect(props.setRetakes).toHaveBeenCalledWith([retakes[0], retakes[2]]);
  rerender(<DockRetakesTray {...props} retakes={props.setRetakes.mock.calls[0]![0]} />);
  expect(list.getByRole('status').textContent).toContain('No markers');
  expect(document.activeElement).toBe(
    group.getByRole('button', { name: 'Good takes 0', pressed: true }),
  );
  fireEvent.click(screen.getByRole('button', { name: /Flag Retake/ }));
  expect(props.addRetake).toHaveBeenCalledWith('retake');
  expect(group.getByRole('button', { name: 'All 2', pressed: true })).toBeTruthy();
  expect(list.getByText('Opening')).toBeTruthy();
  expect(props.clearRetakes).not.toHaveBeenCalled();
  rerender(<DockRetakesTray {...props} retakes={[retakes[0]!]} />);
  const last = list.getByRole('button', { name: 'Remove marker at 00:03' });
  last.focus();
  fireEvent.click(last);
  rerender(<DockRetakesTray {...props} retakes={[]} />);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /Flag Retake/ }));
});
