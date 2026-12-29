import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const couchScript = readFileSync(new URL('../src/couch.js', import.meta.url), 'utf8');

function fixture() {
  let frameId = 0;
  const frames = new Map();
  const listeners = new Map();
  let pads = [];
  let focused = true;
  let visible = true;
  let disabled = false;
  let picks = 0;
  let exits = 0;

  const control = (onClick, left) => ({
    click: onClick,
    focus() { document.activeElement = this; },
    getClientRects() { return [this.getBoundingClientRect()]; },
    getBoundingClientRect() { return { left, top: 0, width: 40, height: 40 }; },
    closest() { return null; },
    scrollIntoView() {},
    matches(selector) { return selector.includes('button:not([disabled])') && !disabled; },
  });
  const picker = control(() => { picks++; }, 0);
  const next = control(() => {}, 100);
  const exit = control(() => { exits++; }, 200);
  const status = { textContent: '', getAttribute: name => name };
  const document = {
    activeElement: null,
    get visibilityState() { return visible ? 'visible' : 'hidden'; },
    hasFocus: () => focused,
    querySelectorAll: () => disabled ? [next, exit] : [picker, next, exit],
    querySelector(selector) {
      if (selector.includes('data-couch-pick')) return disabled ? null : picker;
      if (selector.includes('data-couch-exit')) return exit;
      if (selector.includes('data-couch-controller')) return status;
      if (selector.includes('nav-tab')) return next;
      return null;
    },
    addEventListener: (event, listener) => listeners.set(event, listener),
    removeEventListener: event => listeners.delete(event),
  };
  const windowEvents = new Map();
  const window = {
    addEventListener: (event, listener) => windowEvents.set(event, listener),
    removeEventListener: event => windowEvents.delete(event),
  };
  const navigator = { getGamepads: () => pads };
  const context = {
    window, document, navigator,
    requestAnimationFrame(callback) {
      frames.set(++frameId, callback);
      return frameId;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  runInNewContext(couchScript, context);

  function tick() {
    const scheduled = [...frames.entries()];
    for (const [id, callback] of scheduled) {
      if (frames.delete(id)) callback();
    }
  }
  function key(key, repeat = false) {
    let prevented = false;
    let stopped = false;
    listeners.get('keydown')?.({
      key, repeat,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    });
    return { prevented, stopped };
  }
  function gamepad(pressed = [], mapping = 'standard') {
    pads = [{ id: 'synthetic', index: 0, connected: true, mapping, axes: [0, 0], buttons: Array.from({ length: 16 }, (_, index) => ({ pressed: pressed.includes(index) })) }];
  }
  return {
    tick, key, gamepad, document, picker, next, status,
    get picks() { return picks; },
    get exits() { return exits; },
    get pendingFrames() { return frames.size; },
    get listening() { return listeners.size + windowEvents.size > 0; },
    blur() { focused = false; windowEvents.get('blur')?.(); },
    focus() { focused = true; },
    hide() { visible = false; listeners.get('visibilitychange')?.(); },
    show() { visible = true; listeners.get('visibilitychange')?.(); },
    disable() { disabled = true; },
    disconnect() { pads = []; windowEvents.get('gamepaddisconnected')?.(); },
    cleanup() { window.__wsipCouchCleanup(); },
  };
}

test('standard controller opens one action per press and requires release after reconnect or focus loss', () => {
  const view = fixture();
  view.tick();
  assert.equal(view.document.activeElement, view.picker);
  assert.equal(view.status.textContent, 'data-status-disconnected');
  view.gamepad([0]);
  view.tick(); view.tick();
  assert.equal(view.picks, 0);
  view.gamepad([]); view.tick();
  view.gamepad([0]); view.tick(); view.tick();
  assert.equal(view.picks, 1);
  view.blur(); view.tick();
  view.focus(); view.tick(); view.tick();
  assert.equal(view.picks, 1);
  view.gamepad([]); view.tick();
  view.gamepad([0]); view.tick();
  assert.equal(view.picks, 2);
  view.disconnect(); view.tick();
  view.gamepad([0]); view.tick();
  assert.equal(view.picks, 2);
  view.gamepad([]); view.tick();
  view.disable();
  view.gamepad([0]); view.tick();
  assert.equal(view.picks, 2);
});

test('key repeats are suppressed and Escape exits without propagating to underlying controls', () => {
  const view = fixture();
  view.tick();
  assert.equal(view.key('ArrowRight').prevented, true);
  assert.equal(view.document.activeElement, view.next);
  assert.equal(view.key('ArrowLeft', true).prevented, true);
  assert.equal(view.document.activeElement, view.next);
  assert.equal(view.key('Enter', true).prevented, true);
  assert.equal(view.key(' ', true).prevented, true);
  assert.deepEqual(view.key('Escape'), { prevented: true, stopped: true });
  assert.deepEqual(view.key('Escape', true), { prevented: true, stopped: true });
  assert.equal(view.exits, 1);
  view.cleanup();
  assert.equal(view.listening, false);
  assert.equal(view.pendingFrames, 0);
});

test('enter and exit before initial focus cancels all scheduled input work', () => {
  const view = fixture();
  view.cleanup();
  view.tick();
  assert.equal(view.document.activeElement, null);
  assert.equal(view.pendingFrames, 0);
  assert.equal(view.listening, false);
});

test('a dialog owns spatial focus and Back until its close action returns focus', () => {
  const view = fixture();
  const find = view.document.querySelector;
  let open = true;
  const close = { ...view.next, click() { open = false; view.picker.focus(); } };
  const dialog = {querySelectorAll: () => [close], querySelector: () => close};
  view.document.querySelector = selector => selector === 'dialog[open]' && open ? dialog : find(selector);
  view.tick();
  assert.equal(view.document.activeElement, close);
  view.key('ArrowLeft');
  assert.equal(view.document.activeElement, close);
  view.gamepad([]); view.tick();
  view.gamepad([1]); view.tick(); view.tick();
  assert.equal(open, false);
  assert.equal(view.exits, 0);
  assert.equal(view.document.activeElement, view.picker);
  view.gamepad([]); view.tick();
  view.gamepad([1]); view.tick();
  assert.equal(view.exits, 1);
});

test('Back cancels a launch before dismissing a receipt or exiting', () => {
  const view = fixture();
  view.tick();
  const find = view.document.querySelector;
  let pending = true;
  let dismissed = false;
  const cancel = {click() {pending = false;}};
  view.document.querySelector = selector => selector === '[data-cancel-launch]:enabled' && pending ? cancel : find(selector);
  const close = {...view.next, click() {dismissed = true; view.picker.focus();}};
  const receipt = {querySelector: () => close};
  view.document.activeElement = {matches: () => false, closest: () => receipt};
  view.key('ArrowDown');
  assert.equal(view.document.activeElement, close);
  close.closest = selector => selector === '[data-wsip-result]' ? receipt : null;
  view.key('Escape');
  view.key('Escape', true);
  assert.equal(pending, false);
  assert.equal(dismissed, false);
  assert.equal(view.exits, 0);
  view.key('Escape');
  assert.equal(dismissed, true);
  assert.equal(view.exits, 0);
  assert.equal(view.document.activeElement, view.picker);
});

for (const interruption of ['blur', 'hide', 'disconnect']) {
  test(`a held confirm after ${interruption} between frames needs a fresh press`, () => {
    const view = fixture();
    view.gamepad([]); view.tick();
    // A suspended WebView may never poll while inactive. Reconnect the same ID.
    view[interruption]();
    view.gamepad([0]);
    if (interruption === 'hide') view.show();
    if (interruption === 'blur') view.focus();
    view.tick(); view.tick();
    assert.equal(view.picks, 0);
    view.gamepad([]); view.tick();
    view.gamepad([0]); view.tick(); view.tick();
    assert.equal(view.picks, 1);
    view.cleanup();
    assert.equal(view.listening, false);
  });
}
