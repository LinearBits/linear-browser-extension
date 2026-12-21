// Lets Companion check the jobs the user opens, for Automatic and for Ask me on
// job pages (?mode=ask). Chrome asks for site access only from a click in a
// page of the extension, so the popup and Linear Jobs both open this one.
(() => {
  const api = globalThis.chrome || globalThis.browser;
  const status = document.getElementById('status');
  const turnOn = document.getElementById('connect');
  const cancel = document.getElementById('cancel');
  const mode = new URLSearchParams(location.search).get('mode') === 'ask' ? 'ask' : 'automatic';
  document.getElementById('brand').src =
    api.runtime.getManifest?.().icons?.[32] || 'assets/icons/icon32.png';

  if (mode === 'ask') {
    document.getElementById('title').textContent = 'Ask you about each new job you open?';
    document.getElementById('detail').textContent =
      'When you stay on a job for a few seconds, on Indeed, LinkedIn, a company careers page or any other job site, Companion checks it against your pipeline and offers to add it. Nothing is added until you press Add.';
  }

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
        setStatus('Nothing changed: Companion needs access to the job sites you open.', 'bad');
        return;
      }
      const result = await api.runtime.sendMessage({ action: 'setCaptureMode', mode });
      if (!result?.ok) throw new Error(result?.error || 'Job Companion did not respond.');
      setStatus(
        mode === 'ask'
          ? 'Companion asks on each new job. Open any job to try it.'
          : 'Automatic mode is on. Open any job to try it.',
      );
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
