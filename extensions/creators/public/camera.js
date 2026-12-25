// The camera bubble's picture. This page is framed inside the recorded page, so it must not
// turn the camera on for a page that merely embeds it: the service worker first confirms that
// the dock asked for a camera bubble on this very tab.
const video = document.getElementById('camera');
const note = document.getElementById('note');
let stream = null;

function say(text) {
  note.textContent = text;
  note.hidden = !text;
}

function stop() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
}

function mirror() {
  video.classList.toggle('is-mirrored', location.hash !== '#plain');
}

async function start() {
  mirror();
  let allowed;
  try {
    allowed = await chrome.runtime.sendMessage({
      type: 'creators-kit-event',
      event: 'camera-hello',
    });
  } catch {
    allowed = null;
  }
  if (allowed?.ok !== true) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' },
    });
    video.srcObject = stream;
    say('');
    void chrome.runtime
      .sendMessage({ type: 'creators-kit-event', event: 'camera-state', ok: true })
      .catch(() => {});
  } catch (error) {
    const blocked = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
    say(blocked ? 'Camera blocked' : 'No camera found');
    void chrome.runtime
      .sendMessage({ type: 'creators-kit-event', event: 'camera-state', ok: false, blocked })
      .catch(() => {});
  }
}

window.addEventListener('hashchange', mirror);
window.addEventListener('pagehide', stop);
void start();
