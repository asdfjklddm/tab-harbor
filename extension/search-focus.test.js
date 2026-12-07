'use strict';

// Focus-decision logic smoke checks against the REAL dashboard-runtime.js.
// shouldAutoFocusSearchField is a pure function of document.activeElement, so
// it can be extracted and executed under node --test without a browser.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const runtimeJs = fs.readFileSync(path.join(__dirname, 'dashboard-runtime.js'), 'utf8');

function extractFn(source, name) {
  const re = new RegExp(`function\\s+${name}\\s*\\(`);
  const m = re.exec(source);
  if (!m) throw new Error(`function ${name} not found`);
  const closeParen = source.indexOf(')', m.index);
  let i = source.indexOf('{', closeParen);
  let depth = 0;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return source.slice(m.index, i + 1);
}

const doc = { activeElement: null };
const fn = new Function('document', `${extractFn(runtimeJs, 'shouldAutoFocusSearchField')}\nreturn shouldAutoFocusSearchField;`)(doc);

test('shouldAutoFocusSearchField: no active element → focus', () => {
  doc.activeElement = null;
  assert.equal(fn(), true);
});

test('shouldAutoFocusSearchField: search input focused → no re-focus', () => {
  doc.activeElement = { id: 'headerSearchInput', tagName: 'INPUT' };
  assert.equal(fn(), false);
});

test('shouldAutoFocusSearchField: another input focused → do not steal', () => {
  doc.activeElement = { id: 'todoSearchInput', tagName: 'INPUT' };
  assert.equal(fn(), false);
});

test('shouldAutoFocusSearchField: textarea focused → do not steal', () => {
  doc.activeElement = { tagName: 'TEXTAREA' };
  assert.equal(fn(), false);
});

test('shouldAutoFocusSearchField: button focused → focus search', () => {
  doc.activeElement = { tagName: 'BUTTON' };
  assert.equal(fn(), true);
});

test('shouldAutoFocusSearchField: contenteditable → do not steal', () => {
  doc.activeElement = { tagName: 'DIV', isContentEditable: true };
  assert.equal(fn(), false);
});

test('focusSearchFieldOnForeground & scheduleSearchFocusVerification: respect autoFocusSearchEnabled === false', () => {
  const harnessCode = [
    'const SEARCH_FOCUS_RETRY_DELAYS_MS = [150, 400];',
    'let searchFocusRetryTimer = null;',
    'let searchFocusRetryAttempt = 0;',
    'let searchSuggestionsFocusGuardUntil = 0;',
    extractFn(runtimeJs, 'shouldAutoFocusSearchField'),
    extractFn(runtimeJs, 'isAutoFocusSearchEnabled'),
    extractFn(runtimeJs, 'focusSearchFieldOnForeground'),
    extractFn(runtimeJs, 'scheduleSearchFocusVerification'),
    'return { isAutoFocusSearchEnabled, focusSearchFieldOnForeground, scheduleSearchFocusVerification };',
  ].join('\n');

  let focusCalls = 0;
  let scheduledTimers = 0;
  const mockInput = { focus() { focusCalls += 1; } };
  const mockDoc = { activeElement: null };
  const themePreferences = { autoFocusSearchEnabled: false };
  const mockStorage = { getItem: () => '1' };

  const helpers = new Function(
    'document',
    'themePreferences',
    'localStorage',
    'getSearchSuggestionsInput',
    'setTimeout',
    'clearTimeout',
    harnessCode,
  )(
    mockDoc,
    themePreferences,
    mockStorage,
    () => mockInput,
    () => { scheduledTimers += 1; return 1; },
    () => {},
  );

  assert.equal(helpers.isAutoFocusSearchEnabled(), false);
  helpers.focusSearchFieldOnForeground();
  helpers.scheduleSearchFocusVerification();
  assert.equal(focusCalls, 0);
  assert.equal(scheduledTimers, 0);

  themePreferences.autoFocusSearchEnabled = true;
  assert.equal(helpers.isAutoFocusSearchEnabled(), true);
  helpers.focusSearchFieldOnForeground();
  assert.equal(focusCalls, 1);
});
