/** One question in the window that hosts the prompter, which may be a pop-out. */
export interface WindowQuestion {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
}

/**
 * Asks in `win` itself. A floating window can refuse the browser's own confirm box, and React
 * renders in the opener, so this builds a plain `<dialog>` in the right document.
 */
export function askInWindow(win: Window, question: WindowQuestion): Promise<boolean> {
  const doc = win.document;
  if (doc.querySelector('dialog.yt-tp-ask')) return Promise.resolve(false);
  return new Promise((resolve) => {
    const dialog = doc.createElement('dialog');
    dialog.className = 'yt-tp-ask';
    const title = doc.createElement('h2');
    title.id = 'yt-tp-ask-title';
    title.textContent = question.title;
    const body = doc.createElement('p');
    body.id = 'yt-tp-ask-body';
    body.textContent = question.body;
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.setAttribute('aria-describedby', body.id);

    const settle = (answer: boolean) => {
      win.removeEventListener('pagehide', onGone);
      // close() gives focus back to where it was; remove() alone does not.
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    const onGone = () => settle(false);
    const button = (label: string, answer: boolean) => {
      const element = doc.createElement('button');
      element.type = 'button';
      element.textContent = label;
      element.addEventListener('click', () => settle(answer));
      return element;
    };
    const cancel = button(question.cancelLabel, false);
    const confirm = button(question.confirmLabel, true);
    confirm.className = 'is-confirm';
    const actions = doc.createElement('div');
    actions.append(cancel, confirm);
    dialog.append(title, body, actions);

    // The prompter's own keys (Space, Escape, R) listen on the window.
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      settle(false);
    });
    win.addEventListener('pagehide', onGone);
    doc.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
