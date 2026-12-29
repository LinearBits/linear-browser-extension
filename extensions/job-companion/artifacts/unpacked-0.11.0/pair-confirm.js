// Extension-owned confirmation for pairing from Linear Jobs: the account
// email comes from the server's bootstrap, never from the page that asked.
(() => {
  // The window opens focused while the user may still be typing: keys pressed
  // in this window right away must never connect.
  const INPUT_DELAY_MS = 800;
  const api = globalThis.chrome || globalThis.browser;
  const title = document.getElementById('title');
  const detail = document.getElementById('detail');
  const status = document.getElementById('status');
  const connect = document.getElementById('connect');
  const cancel = document.getElementById('cancel');
  const closeButton = document.getElementById('close');
  document.getElementById('brand').src = api.runtime.getManifest?.().icons?.[32] || 'assets/icons/icon32.png';
  closeButton.addEventListener('click', () => window.close());
  let answered = false;

  function send(action, payload = {}) {
    return Promise.resolve(api.runtime.sendMessage({ ...payload, action })).catch((error) => ({
      ok: false,
      error: error?.message || 'Job Companion did not respond.',
    }));
  }

  function setStatus(text, tone = '') {
    status.textContent = text;
    status.dataset.tone = tone;
  }

  function stopPairing(message, error = '') {
    answered = true;
    title.textContent = message;
    detail.textContent = 'Start pairing again from Linear Jobs.';
    setStatus(error, 'bad');
    connect.hidden = true;
    cancel.hidden = true;
    closeButton.hidden = false;
    title.focus();
  }

  async function answer(pending, accept) {
    connect.disabled = true;
    cancel.disabled = true;
    setStatus(accept ? 'Connecting…' : 'Canceling…');
    const result = await send('confirmPairing', { id: pending.id, accept });
    if (!result?.ok) {
      // A confirmation consumes the pending request even if saving it fails.
      stopPairing(accept ? 'Couldn’t connect Job Companion' : 'Couldn’t cancel pairing', result?.error);
      return;
    }
    connect.hidden = true;
    cancel.hidden = true;
    setStatus(accept ? 'Connected. You can close this window.' : 'Canceled.');
    setTimeout(() => window.close(), accept ? 900 : 200);
  }

  async function load() {
    const result = await send('getPendingPairing');
    if (!result?.ok) {
      stopPairing('Couldn’t check the pairing request', result?.error);
      return;
    }
    const pending = result?.pending;
    const expire = () => {
      if (!answered) stopPairing('This pairing request expired.');
    };
    if (!pending?.id) {
      expire();
      return;
    }
    if (pending.expiresAt) {
      const remaining = Date.parse(pending.expiresAt) - Date.now();
      if (remaining <= 0) return expire();
      if (Number.isFinite(remaining)) setTimeout(expire, remaining);
    }
    title.textContent = pending.accountEmail
      ? `Connect Job Companion to ${pending.accountEmail}?`
      : 'Connect Job Companion to this Linear Jobs account?';
    const switching = pending.switching
      ? `This browser is connected to ${pending.previousEmail || 'another Linear Jobs account'}. Its queued updates stay saved here for when it pairs again.`
      : 'Job Companion will save jobs and sync applications with this account.';
    detail.textContent = pending.accountEmail
      ? switching
      : `This account's email is unavailable. Connect only if you just started pairing in Linear Jobs. ${switching}`;
    connect.hidden = false;
    cancel.hidden = false;
    connect.disabled = true;
    cancel.disabled = true;
    const readyAt = Date.now() + INPUT_DELAY_MS;
    setTimeout(() => {
      if (answered) return;
      connect.disabled = false;
      cancel.disabled = false;
    }, INPUT_DELAY_MS);
    const ready = (event) => event.isTrusted !== false && Date.now() >= readyAt;
    const once = (accept) => {
      if (answered) return;
      answered = true;
      void answer(pending, accept);
    };
    // A pointer click (detail > 0) or a fresh Enter on Connect; never Space,
    // a held key, or a click the keyboard synthesized.
    connect.addEventListener('click', (event) => {
      if (ready(event) && Number(event.detail) > 0) once(true);
    });
    connect.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
      if (event.key === 'Enter' && !event.repeat && ready(event)) once(true);
    });
    cancel.addEventListener('click', (event) => {
      if (ready(event)) once(false);
    });
    title.focus();
  }

  void load();
})();
