import { LOCAL_VIDEO_STUDIO_URL, studioUrl } from './capture-hosts.js';
import './options-history.js';

// An unpacked install keeps running the manifest Chrome loaded until the extension reloads,
// even after a rebuild on disk. Show both versions and offer the reload (automatic with
// ?update=1, so a rebuilt copy can be applied without visiting chrome://extensions).
const versionLine = document.getElementById('version');
const runningManifest = chrome.runtime.getManifest();
const running = runningManifest.version_name ?? runningManifest.version;
async function builtVersion() {
  try {
    const response = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const manifest = await response.json();
    const version = manifest.version_name ?? manifest.version;
    return typeof version === 'string' ? version : null;
  } catch {
    return null;
  }
}
void builtVersion().then((onDisk) => {
  if (!onDisk || onDisk === running) {
    versionLine.textContent = `Version ${running} · up to date`;
    return;
  }
  versionLine.classList.add('is-stale');
  versionLine.textContent = `Running ${running}; build ${onDisk} is on disk. `;
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload to the new build';
  reload.addEventListener('click', () => chrome.runtime.reload());
  versionLine.append(reload);
  if (new URLSearchParams(location.search).get('update') === '1') chrome.runtime.reload();
});

const form = document.getElementById('studio-form');
const input = document.getElementById('studio-url');
const status = document.getElementById('status');

chrome.storage.local.get('studioUrl').then(({ studioUrl: saved }) => {
  input.value = studioUrl(saved) ?? '';
  input.placeholder = LOCAL_VIDEO_STUDIO_URL;
}, () => {
  status.textContent = 'Could not read the saved settings. Reload this page.';
});
input.addEventListener('input', () => input.removeAttribute('aria-invalid'));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = input.value.trim();
  try {
    if (!value) {
      await chrome.storage.local.remove('studioUrl');
      status.textContent = 'No script studio. Paste or write scripts in the prompter.';
      return;
    }
    const next = studioUrl(value);
    if (!next) {
      status.textContent = `Use your Linear Video Studio (${LOCAL_VIDEO_STUDIO_URL}) or a LinearBits studio address.`;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    await chrome.storage.local.set({ studioUrl: next });
    input.value = next;
    status.textContent = 'Saved. That studio can now send scripts to the prompter.';
  } catch {
    status.textContent = 'Could not save this setting.';
  }
});

const layoutStatus = document.getElementById('layout-status');
const size = document.getElementById('recording-size');
const toggles = [
  ['prompter-on-top', 'capturePrompterOnTop', true],
  ['clean-window', 'captureCleanDefault', true],
  ['make-room', 'captureDockMakeRoom', true],
];

chrome.storage.local
  .get([
    'captureRecordingSize',
    'captureCleanDefault',
    'captureDockMakeRoom',
    'capturePrompterOnTop',
  ])
  .then((saved) => {
    if (['fit', '720p', '1080p'].includes(saved.captureRecordingSize))
      size.value = saved.captureRecordingSize;
    for (const [id, key, fallback] of toggles) {
      document.getElementById(id).checked = typeof saved[key] === 'boolean' ? saved[key] : fallback;
    }
  })
  .catch(() => {
    layoutStatus.textContent = 'Could not load saved settings.';
  });

const save = async (values, message) => {
  try {
    await chrome.storage.local.set(values);
    layoutStatus.textContent = message;
  } catch {
    layoutStatus.textContent = 'Could not save this setting.';
  }
};

size.addEventListener('change', () =>
  save({ captureRecordingSize: size.value }, 'Arrange will use this size.'),
);
for (const [id, key] of toggles) {
  const toggle = document.getElementById(id);
  toggle.addEventListener('change', () => save({ [key]: toggle.checked }, 'Saved.'));
}

const shortcuts = document.getElementById('shortcuts');
const privacyLink = document.getElementById('privacy-link');
if (privacyLink && runningManifest.homepage_url) {
  try {
    const home = new URL(runningManifest.homepage_url);
    privacyLink.href = `${home.origin}/capture-extension.html#privacy`;
  } catch {
    // Keep static fallback href.
  }
}
chrome.commands.getAll().then((commands) => {
  for (const command of commands) {
    const row = document.createElement('div');
    const key = document.createElement('dt');
    const text = document.createElement('dd');
    key.textContent = command.shortcut || 'Not set';
    text.textContent =
      command.name === '_execute_action' ? 'Open the capture dock' : command.description;
    row.append(key, text);
    shortcuts.append(row);
  }
}).catch(() => {});
