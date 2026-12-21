// Turns automatic mode on. Chrome asks for site access only from a click in a
// page of the extension, so the popup and Linear Jobs both open this one.
(() => {
  const api = globalThis.chrome || globalThis.browser;
  const status = document.getElementById('status');
  const turnOn = document.getElementById('connect');
  const cancel = document.getElementById('cancel');
  document.getElementById('brand').src =
    api.runtime.getManifest?.().icons?.[32] || 'assets/icons/icon32.png';

  function setStatus(text, tone = '') {
    status.textContent = text;
    status.dataset.tone = tone;
  }

  cancel.addEventListener('click', () => window.close());
  turnOn.addEventListener('click', async () => {
    turnOn.disabled = true;
    setStatus('');
    try {
      const granted = await api.permissions.request({ origins: ['https://*/*'] });
      if (!granted) {
        setStatus('Automatic mode stays off: it needs access to the job sites you open.', 'bad');
        return;
      }
      const result = await api.runtime.sendMessage({ action: 'setCaptureMode', mode: 'automatic' });
      if (!result?.ok) throw new Error(result?.error || 'Job Companion did not respond.');
      setStatus('Automatic mode is on. Open any job to try it.');
      turnOn.hidden = true;
      cancel.textContent = 'Close';
      setTimeout(() => window.close(), 1500);
    } catch (error) {
      setStatus(error?.message || String(error), 'bad');
    } finally {
      turnOn.disabled = false;
    }
  });
})();
