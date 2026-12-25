// The camera bubble's picture. This page is framed inside the recorded page and never opens
// the camera: inside a web page Chrome would ask for it in that website's name. The dock holds
// the camera and sends the picture here over a local connection, once the service worker has
// confirmed that this frame sits on the page being recorded.
const video = document.getElementById('camera');
const note = document.getElementById('note');
const peer = crypto.randomUUID();
let link = null;

function say(text) {
  note.textContent = text;
  note.hidden = !text;
}

function mirror() {
  video.classList.toggle('is-mirrored', location.hash !== '#plain');
}

function drop() {
  link?.close();
  link = null;
  video.srcObject = null;
}

const live = () => Boolean(video.srcObject) && link?.connectionState === 'connected';

/** Every candidate travels inside the one answer, so nothing has to follow it. */
function gathered(connection) {
  if (connection.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      connection.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => connection.iceGatheringState === 'complete' && done();
    connection.addEventListener('icegatheringstatechange', check);
    setTimeout(done, 1500);
  });
}

async function answer(sdp) {
  drop();
  const connection = new RTCPeerConnection();
  link = connection;
  connection.addEventListener('track', (event) => {
    if (link !== connection) return;
    video.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    say('');
  });
  connection.addEventListener('connectionstatechange', () => {
    if (link !== connection) return;
    if (['failed', 'closed', 'disconnected'].includes(connection.connectionState)) {
      drop();
      say('Starting the camera…');
    }
  });
  await connection.setRemoteDescription({ type: 'offer', sdp });
  await connection.setLocalDescription(await connection.createAnswer());
  await gathered(connection);
  return connection.localDescription.sdp;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return undefined;
  if (message?.type !== 'creators-camera' || message.peer !== peer || message.op !== 'offer')
    return undefined;
  answer(message.sdp).then(
    (sdp) => sendResponse({ ok: true, sdp }),
    () => sendResponse({ ok: false }),
  );
  return true;
});

/** Ask again until the picture arrives: the dock may still be waiting for the camera. */
async function hello() {
  if (live()) return;
  try {
    const reply = await chrome.runtime.sendMessage({
      type: 'creators-kit-event',
      event: 'camera-hello',
      peer,
      // The page kit named this frame when it made it; the service worker asks the kit back.
      ticket: window.name,
    });
    if (!live()) say(reply?.ok === true ? 'Starting the camera…' : '');
  } catch {
    // The extension was reloaded: this frame goes away with the page kit.
  }
}

mirror();
window.addEventListener('hashchange', mirror);
window.addEventListener('pagehide', drop);
setInterval(hello, 2000);
void hello();
