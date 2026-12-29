// Couch input is scoped to this WebView and opt-in. It does not register OS
// hotkeys or start games automatically.
window.__wsipCouchCleanup?.();
(() => {
  const actionable = 'button:not([disabled]),a[href],summary,input:not([disabled]),select:not([disabled]),textarea:not([disabled])';
  const dialog = () => document.querySelector('dialog[open]');
  const visible = element => element.getClientRects().length > 0 &&
    !element.closest('[hidden],[inert]') && (element.checkVisibility?.({visibilityProperty:true}) ?? true);
  const targets = () => [...(dialog() || document).querySelectorAll(actionable)].filter(visible);
  const current = () => document.activeElement;
  const chooseInitial = () => {
    const target = dialog() ? targets()[0] :
      current()?.closest('[data-wsip-result]')?.querySelector('[data-close-result]') ||
      document.querySelector('[data-couch-pick]:not([disabled])') || document.querySelector('.nav-tab.active');
    if (target && visible(target)) target.focus();
  };

  function direction(horizontal, vertical) {
    const elements = targets();
    const from = current();
    if (!elements.includes(from)) {
      chooseInitial();
      return;
    }
    const rect = from.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    let nearest;
    let best = Infinity;
    for (const element of elements) {
      if (element === from) continue;
      const box = element.getBoundingClientRect();
      const dx = box.left + box.width / 2 - x;
      const dy = box.top + box.height / 2 - y;
      const forward = dx * horizontal + dy * vertical;
      if (forward <= 1) continue;
      const lateral = Math.abs(dx * vertical - dy * horizontal);
      const cost = forward + 2.5 * lateral;
      if (cost < best) {
        best = cost;
        nearest = element;
      }
    }
    if (nearest) {
      nearest.focus();
      nearest.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function confirm() {
    const target = current();
    if (target && targets().includes(target) && target.matches('button:not([disabled]),a[href],summary,input[type=checkbox]:not([disabled]),input[type=radio]:not([disabled])')) {
      target.click();
    }
  }
  function back() {
    const modal = dialog();
    if (modal) {
      modal.querySelector('#native-close-detail')?.click();
      return;
    }
    const pending = document.querySelector('[data-cancel-launch]:enabled');
    if (pending) {
      pending.click();
      return;
    }
    const receipt = current()?.closest('[data-wsip-result]');
    if (receipt) {
      receipt.querySelector('[data-close-result]')?.click();
      return;
    }
    document.querySelector('[data-couch-exit="true"]')?.click();
  }
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function keyboard(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) back();
      return;
    }
    // Leave native editing, slider and select interaction in place.
    if (current()?.matches('input,textarea,select,[contenteditable]')) return;
    if (directions[event.key]) {
      event.preventDefault();
      if (!event.repeat) direction(...directions[event.key]);
    } else if ((event.key === 'Enter' || event.key === ' ') && event.repeat) {
      event.preventDefault();
    }
  }
  document.addEventListener('keydown', keyboard, true);
  const initialFrame = requestAnimationFrame(chooseInitial);

  let frame;
  let previous = null;
  let padKey = null;
  // The WebView can suspend animation frames for the entire interruption.
  // Discard the old edge state even if the same controller returns before poll().
  function resetPad() {
    previous = null;
    padKey = null;
  }
  window.addEventListener('blur', resetPad);
  window.addEventListener('gamepaddisconnected', resetPad);
  document.addEventListener('visibilitychange', resetPad);
  function setControllerStatus(kind) {
    const status = document.querySelector('[data-couch-controller]');
    if (status) {
      const message = status.getAttribute('data-status-' + kind) || '';
      if (status.textContent !== message) status.textContent = message;
    }
  }
  function poll() {
    let pad;
    let unavailable = false;
    try {
      if (typeof navigator.getGamepads !== 'function') unavailable = true;
      else pad = [...navigator.getGamepads()].find(candidate => candidate && candidate.connected && candidate.mapping === 'standard');
    } catch {
      unavailable = true;
    }
    if (unavailable) {
      setControllerStatus('unavailable');
      resetPad();
    } else if (!pad) {
      setControllerStatus('disconnected');
      resetPad();
    } else {
      setControllerStatus('connected');
      const key = pad.index + ':' + pad.id;
      const pressed = index => pad.buttons[index]?.pressed === true;
      const x = pad.axes[0] || 0;
      const y = pad.axes[1] || 0;
      const next = [
        pressed(14) || x < -0.7,
        pressed(15) || x > 0.7,
        pressed(12) || y < -0.7,
        pressed(13) || y > 0.7,
        pressed(0),
        pressed(1)
      ];
      // On reconnect or focus regain, require release before actions. Holding a
      // button during connection must never start a spin or open a game.
      if (padKey === key && previous && document.hasFocus() && document.visibilityState === 'visible') {
        const action = [() => direction(-1, 0), () => direction(1, 0), () => direction(0, -1), () => direction(0, 1), confirm, back];
        const edge = index => next[index] && !previous[index];
        if (edge(5)) back();
        else {
          const movement = [0, 1, 2, 3].find(edge);
          if (movement !== undefined) action[movement]();
          else if (edge(4)) confirm();
        }
      }
      previous = document.hasFocus() && document.visibilityState === 'visible' ? next : null;
      padKey = key;
    }
    frame = requestAnimationFrame(poll);
  }
  frame = requestAnimationFrame(poll);
  window.__wsipCouchCleanup = () => {
    document.removeEventListener('keydown', keyboard, true);
    window.removeEventListener('blur', resetPad);
    window.removeEventListener('gamepaddisconnected', resetPad);
    document.removeEventListener('visibilitychange', resetPad);
    cancelAnimationFrame(initialFrame);
    cancelAnimationFrame(frame);
    delete window.__wsipCouchCleanup;
  };
})();
