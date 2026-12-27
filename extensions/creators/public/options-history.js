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
  summary.textContent =
    note ||
    (sessions.length
      ? `${sessions.length} saved session${sessions.length === 1 ? '' : 's'}, ${clockLabel(total)} on the take clock.`
      : 'No saved sessions.');
}

exportButton?.addEventListener('click', async () => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(await read(), null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'linearbits-creators-sessions.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

let armed = 0;
clearButton?.addEventListener('click', async (event) => {
  // Deleting cannot be undone, so the button asks once more, and a double-click only asks.
  if (event.detail > 1) return;
  if (Date.now() - armed > 5000) {
    armed = Date.now();
    clearButton.textContent = 'Delete them for good?';
    setTimeout(() => {
      clearButton.textContent = 'Delete all sessions';
    }, 5000);
    return;
  }
  armed = 0;
  clearButton.textContent = 'Delete all sessions';
  await chrome.storage.local.remove(HISTORY_KEY);
  await show('All saved sessions were deleted.');
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[HISTORY_KEY]) void show();
});
if (summary) void show();
