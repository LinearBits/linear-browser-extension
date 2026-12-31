import { HISTORY_KEY } from './background-session.js';
import { clockLabel, normalizeHistory, summarize } from './session-kit.js';

// Saved recording sessions: how many there are, and the two things a person may want to do
// with them from Settings. The dock's Session menu shows them one by one.
const summary = document.getElementById('history-summary');
const exportButton = document.getElementById('history-export');
const clearButton = document.getElementById('history-clear');

const read = async () =>
  normalizeHistory((await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY]);

async function show(note = '') {
  const sessions = await read();
  const total = sessions.reduce((sum, item) => sum + summarize(item, Date.now()).duration, 0);
  exportButton.disabled = clearButton.disabled = sessions.length === 0;
  if (sessions.length === 0) disarm();
  summary.textContent =
    note ||
    (sessions.length
      ? `${sessions.length} saved session${sessions.length === 1 ? '' : 's'}, ${clockLabel(total)} on the take clock.`
      : 'No saved sessions.');
}

exportButton?.addEventListener('click', async () => {
  let sessions;
  try {
    sessions = await read();
  } catch {
    summary.textContent = 'Could not read the saved sessions. Try again.';
    return;
  }
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(sessions, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'linearbits-creators-sessions.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

let armed = 0;
let disarmTimer;
const disarm = () => {
  clearTimeout(disarmTimer);
  disarmTimer = undefined;
  armed = 0;
  if (clearButton) clearButton.textContent = 'Delete all sessions';
};
clearButton?.addEventListener('click', async (event) => {
  // Deleting cannot be undone, so the button asks once more, and a double-click only asks.
  if (event.detail > 1) return;
  if (Date.now() - armed > 5000) {
    clearTimeout(disarmTimer);
    armed = Date.now();
    clearButton.textContent = 'Delete them for good?';
    disarmTimer = setTimeout(disarm, 5000);
    return;
  }
  disarm();
  try {
    await chrome.storage.local.remove(HISTORY_KEY);
    await show('All saved sessions were deleted.');
  } catch {
    summary.textContent = 'Could not delete the saved sessions. Try again.';
  }
});

const refresh = (note = '') =>
  show(note).catch(() => {
    summary.textContent = 'Could not read the saved sessions. Reload this page.';
  });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[HISTORY_KEY])
    void refresh(changes[HISTORY_KEY].newValue ? '' : 'All saved sessions were deleted.');
});
if (summary) void refresh();
