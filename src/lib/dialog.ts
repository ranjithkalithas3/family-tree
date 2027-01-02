// in-app message box; with requireWord the button works only after the word is typed
export function ask(text: string, requireWord = '', okLabel = 'OK', cancel = true): Promise<boolean> {
  return new Promise(resolve => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><p></p><input autocapitalize="characters"><div class="action-row"><button type="button" class="btn"></button><button type="button" class="btn secondary">Cancel</button></div></div>';
    const input = back.querySelector('input')!;
    const [ok, no] = Array.from(back.querySelectorAll('button'));
    input.type = 'text';
    input.autocomplete = 'off';
    input.autocapitalize = 'none';
    input.setAttribute('autocorrect', 'off');
    input.spellcheck = false;
    input.setAttribute('aria-label', requireWord ? `Type ${requireWord} to confirm` : 'Confirmation input');
    back.querySelector('p')!.textContent = text;
    back.querySelector('p')!.style.whiteSpace = 'pre-wrap';
    ok.textContent = okLabel;
    if (requireWord) {
      input.placeholder = `Type ${requireWord}`;
      ok.disabled = true;
      ok.className = 'btn danger';
      const syncConfirmation = () => {
        ok.disabled = input.value.trim().toUpperCase() !== requireWord;
      };
      input.addEventListener('input', syncConfirmation);
      input.addEventListener('change', syncConfirmation);
      input.addEventListener('keyup', syncConfirmation);
    } else input.remove();
    if (!cancel) no.remove();
    const close = (v: boolean) => { back.remove(); window.removeEventListener('hashchange', leave); resolve(v); };
    const leave = () => close(false);
    window.addEventListener('hashchange', leave);
    ok.onclick = () => {
      // Re-check the live value on click: mobile keyboards can deliver the
      // final input event immediately before the click handler.
      if (requireWord && input.value.trim().toUpperCase() !== requireWord) return;
      close(true);
    };
    no.onclick = () => close(false);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !ok.disabled) { event.preventDefault(); close(true); }
      if (event.key === 'Escape') { event.preventDefault(); close(false); }
    });
    document.body.appendChild(back);
    if (requireWord) input.focus(); else ok.focus();
  });
}


// Present distinct post-action choices without overloading Cancel.
export function choose(
  message: string,
  actions: { label: string; value: string }[]
): Promise<string | null> {
  return new Promise(resolve => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const paragraph = document.createElement('p');
    paragraph.textContent = message;
    paragraph.style.whiteSpace = 'pre-wrap';
    const row = document.createElement('div');
    row.className = 'action-row';
    const close = (value: string | null) => {
      back.remove();
      window.removeEventListener('hashchange', leave);
      resolve(value);
    };
    const leave = () => close(null);
    actions.forEach((action, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = index === 0 ? 'btn' : 'btn secondary';
      button.textContent = action.label;
      button.addEventListener('click', () => close(action.value), { once: true });
      row.appendChild(button);
    });
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn secondary';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => close(null), { once: true });
    row.appendChild(cancel);
    modal.append(paragraph, row);
    back.appendChild(modal);
    window.addEventListener('hashchange', leave);
    document.body.appendChild(back);
  });
}
