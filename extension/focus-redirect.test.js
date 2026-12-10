'use strict';

// Behavioral tests for early new-tab search focus (extension/focus-redirect.js).
// The script must NEVER call location.replace (navigating away from the
// overridden chrome://newtab/ or edge://newtab/ virtual URL hides the browser's
// bookmarks/favorites bar in "Only on new tabs" mode), while still focusing
// #headerSearchInput on DOMContentLoaded when auto-focus is enabled.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, 'focus-redirect.js'), 'utf8');

function runScript({ search = '', pathname = '/index.html', hash = '', storage = {}, doc = undefined } = {}) {
  let replacedWith = null;
  const location = {
    search,
    pathname,
    hash,
    replace(target) {
      replacedWith = target;
    },
  };
  const localStorage = {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null;
    },
  };
  const fn = new Function('location', 'localStorage', 'document', code);
  fn(location, localStorage, doc);
  return replacedWith;
}

test('focus-redirect: never redirects away from native new-tab URL (preserves NTP-only bookmarks/favorites bar)', () => {
  assert.equal(runScript({ search: '', pathname: '/extension/index.html', hash: '' }), null);
  assert.equal(runScript({ search: '', pathname: '/index.html', hash: '#x' }), null);
  assert.equal(runScript({ search: '?focus=1', pathname: '/index.html', hash: '' }), null);
  assert.doesNotMatch(code, /location\.replace\s*\(/);
});

test('focus-redirect: auto-focus disabled → skips redirect and skips DOMContentLoaded focus', () => {
  let listenerRegistered = false;
  let focusCalled = false;
  const doc = {
    activeElement: null,
    getElementById() {
      return { focus() { focusCalled = true; } };
    },
    addEventListener() {
      listenerRegistered = true;
    },
  };
  const target = runScript({
    search: '',
    pathname: '/index.html',
    storage: { tabHarborAutoFocusSearch: '0' },
    doc,
  });
  assert.equal(target, null);
  assert.equal(listenerRegistered, false);
  assert.equal(focusCalled, false);
});

test('focus-redirect: enabled without query → focuses #headerSearchInput on DOMContentLoaded without redirecting', () => {
  let domReadyCb = null;
  let focusArgs = null;
  const doc = {
    activeElement: null,
    getElementById(id) {
      if (id !== 'headerSearchInput') return null;
      return {
        focus(opts) {
          focusArgs = opts;
        },
      };
    },
    addEventListener(event, cb) {
      if (event === 'DOMContentLoaded') domReadyCb = cb;
    },
  };
  const target = runScript({
    search: '',
    pathname: '/index.html',
    storage: { tabHarborAutoFocusSearch: '1' },
    doc,
  });
  assert.equal(target, null);
  assert.equal(typeof domReadyCb, 'function');
  domReadyCb();
  assert.deepEqual(focusArgs, { preventScroll: true });
});

test('focus-redirect: does not steal focus when another form field is already focused', () => {
  let domReadyCb = null;
  let focusCalled = false;
  const doc = {
    activeElement: { tagName: 'INPUT' },
    getElementById(id) {
      if (id !== 'headerSearchInput') return null;
      return {
        focus() {
          focusCalled = true;
        },
      };
    },
    addEventListener(event, cb) {
      if (event === 'DOMContentLoaded') domReadyCb = cb;
    },
  };
  runScript({ storage: { tabHarborAutoFocusSearch: '1' }, doc });
  assert.equal(typeof domReadyCb, 'function');
  domReadyCb();
  assert.equal(focusCalled, false);
});
