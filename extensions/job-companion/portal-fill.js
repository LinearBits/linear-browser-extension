// Explicit user-click credential fill routine injected only when the user
// clicks "Fill login" inside Job Companion. Never clicks Submit, never runs
// during automatic autofill, and never touches CAPTCHA, OTP, or hidden fields.
export function fillPortalCredentials(payload = {}) {
  const email = String(payload.email || '').trim();
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');
  const expectedHost = String(payload.expectedHost || '')
    .trim()
    .toLowerCase();

  const loc = window.location;
  const host = String(loc.hostname || '')
    .trim()
    .toLowerCase();
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (loc.protocol !== 'https:' && !(loc.protocol === 'http:' && loopback)) {
    throw new Error('Portal logins can only be filled on HTTPS pages.');
  }
  if (expectedHost && host !== expectedHost) {
    throw new Error(`This login is for ${expectedHost}, not ${host}.`);
  }

  function isVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const type = String(el.type || '').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'checkbox' || type === 'radio' || type === 'file') {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function descriptor(el) {
    const labelText = el.id
      ? Array.from(document.querySelectorAll('label'))
          .filter((l) => l.htmlFor === el.id)
          .map((l) => l.textContent || '')
          .join(' ')
      : '';
    const parentLabel = el.closest?.('label')?.textContent || '';
    return [
      el.type,
      el.name,
      el.id,
      el.autocomplete,
      el.placeholder,
      el.getAttribute('aria-label'),
      el.getAttribute('data-automation-id'),
      labelText,
      parentLabel,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase();
  }

  function setNativeValue(el, value) {
    const proto = Object.getPrototypeOf(el);
    const setter =
      Object.getOwnPropertyDescriptor(proto, 'value')?.set ||
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const isConfirmCue = (desc) => /\b(confirm|verify|re-?enter|repeat|retype)\b/.test(desc);
  const isExcludedTextDesc = (desc) =>
    /\b(search|query|code|otp|token|pin|captcha|phone|tel|first[- ]?name|last[- ]?name|zip|postal|city|country)\b/.test(
      desc,
    );
  const isEligibleTextInput = (el) => {
    if (!isVisible(el) || el.value) return false;
    const type = String(el.type || 'text').toLowerCase();
    if (!['text', 'email', ''].includes(type)) return false;
    return !isExcludedTextDesc(descriptor(el));
  };

  function loginContainerFor(anchor) {
    if (!anchor) return null;
    if (anchor.form) return anchor.form;
    const form = anchor.closest?.('form');
    if (form) return form;
    const dialog = anchor.closest?.('[role="dialog"], dialog');
    if (dialog) return dialog;
    const docBody = document.body;
    const docEl = document.documentElement;
    let node = anchor.parentElement || null;
    while (node && node !== docBody && node !== docEl && node !== document) {
      const inputs = Array.from(node.querySelectorAll?.('input') || []);
      if (inputs.some((cand) => cand !== anchor && isEligibleTextInput(cand))) {
        return node;
      }
      node = node.parentElement || null;
    }
    return null;
  }

  function inContainer(el, container) {
    if (!container) return false;
    if (typeof container.contains === 'function') return container.contains(el);
    return Array.from(container.querySelectorAll?.('input') || []).includes(el);
  }

  const allInputs = Array.from(document.querySelectorAll('input')).filter(isVisible);
  const passwordInputs = allInputs.filter((el) => {
    if (String(el.type || '').toLowerCase() !== 'password') return false;
    const desc = descriptor(el);
    return !/\b(current[- ]?password|old[- ]?password|otp|passcode|pin|verification)\b/.test(desc);
  });

  const emptyPasswords = passwordInputs.filter((el) => !el.value);
  const anchorPassword = emptyPasswords[0] || passwordInputs[0] || null;
  const container = loginContainerFor(anchorPassword);

  const filled = [];
  if (password && anchorPassword && !anchorPassword.value) {
    setNativeValue(anchorPassword, password);
    filled.push('Password');
    if (container) {
      const confirmPw = emptyPasswords.find(
        (el) => el !== anchorPassword && !el.value && inContainer(el, container) && isConfirmCue(descriptor(el)),
      );
      if (confirmPw) {
        setNativeValue(confirmPw, password);
        filled.push('Confirm password');
      }
    }
  }

  let textInputs = [];
  if (anchorPassword) {
    textInputs = container
      ? Array.from(container.querySelectorAll?.('input') || []).filter(isEligibleTextInput)
      : [];
  } else {
    textInputs = allInputs.filter(isEligibleTextInput);
  }

  let activeTextContainer = container;
  let emailFilled = 0;
  let usernameFilled = false;
  for (const el of textInputs) {
    const type = String(el.type || '').toLowerCase();
    const desc = descriptor(el);
    const isEmailField =
      type === 'email' ||
      /(?:^|[^a-z])(e-?mail|verify ?email|confirm ?email|re-?enter ?email)|emailaddress|useremail|loginemail|verifyemail|confirmemail/.test(desc);
    const isUserField =
      /(?:^|[^a-z])(user[- ]?name|login id|user id|account id)|username|loginid|userid/.test(desc);
    if (isEmailField && email && emailFilled < 2) {
      if (emailFilled === 0) {
        setNativeValue(el, email);
        filled.push('Email');
        emailFilled += 1;
        if (!activeTextContainer) activeTextContainer = loginContainerFor(el);
      } else if (activeTextContainer && inContainer(el, activeTextContainer) && isConfirmCue(desc)) {
        setNativeValue(el, email);
        filled.push('Confirm email');
        emailFilled += 1;
      }
    } else if (
      isUserField &&
      (username || email) &&
      !usernameFilled &&
      (!activeTextContainer || inContainer(el, activeTextContainer))
    ) {
      setNativeValue(el, username || email);
      filled.push('Username');
      usernameFilled = true;
      if (!activeTextContainer) activeTextContainer = loginContainerFor(el);
    }
  }

  if (!emailFilled && !usernameFilled && email) {
    const genericLogin = textInputs.find((el) => /\b(login|account|sign[- ]?in)\b/.test(descriptor(el)));
    if (genericLogin) {
      setNativeValue(genericLogin, username || email);
      filled.push('Email / Username');
    }
  }

  return { filled, host };
}
