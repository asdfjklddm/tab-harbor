'use strict';

// Behavioral + source-contract tests for the dashboard tab-row multi-select
// and batch-drag feature (commit 40378a8 and its follow-up fixes).
//
// Unlike the regex-only ui-regression tests, the first group here EXECUTES the
// real order-building helpers extracted from dashboard-runtime.js, so a wrong
// drop position or a duplicated chip actually fails the test.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeSessionGroups, pruneSessionGroups } = require('./session-groups.js');

const runtimeJs = fs.readFileSync(path.join(__dirname, 'dashboard-runtime.js'), 'utf8');
const uiHelpersJs = fs.readFileSync(path.join(__dirname, 'ui-helpers.js'), 'utf8');

// ---------------------------------------------------------------------------
// Extract a top-level `function NAME(...) { ... }` body by brace matching.
// ---------------------------------------------------------------------------
function extractFn(source, name) {
  const re = new RegExp(`\\b(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const m = re.exec(source);
  if (!m) throw new Error(`function ${name} not found`);
  // Skip the parameter list (which may itself contain braces for destructured
  // defaults) and start at the function body brace.
  const closeParen = source.indexOf(')', m.index);
  if (closeParen === -1) throw new Error(`function ${name} has no parameter close`);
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

function extractConst(source, name) {
  const re = new RegExp(`const\\s+${name}\\s*=\\s*\\{[^}]*\\};`);
  const m = re.exec(source);
  if (!m) throw new Error(`const ${name} not found`);
  return m[0];
}

function chipNode(id) {
  return { dataset: { chipSortId: id } };
}

function placeholderNode() {
  return { __placeholder: true };
}

// ---------------------------------------------------------------------------
// Behavioral: buildBatchOrderedIdsFromList
// ---------------------------------------------------------------------------
test('buildBatchOrderedIdsFromList places the whole batch at the drop point', () => {
  const fn = new Function(`${extractFn(runtimeJs, 'buildBatchOrderedIdsFromList')}\nreturn buildBatchOrderedIdsFromList;`)();
  const list = (children) => ({ children });

  // Batch dragged below the last row.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([chipNode('A'), chipNode('B'), chipNode('C'), chipNode('D'), chipNode('E'), globalThis.pageChipPlaceholderEl]), ['B', 'C', 'D']),
    ['A', 'E', 'B', 'C', 'D']
  );

  // Batch dragged to the top.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([globalThis.pageChipPlaceholderEl, chipNode('A'), chipNode('B'), chipNode('C'), chipNode('D'), chipNode('E')]), ['B', 'C', 'D']),
    ['B', 'C', 'D', 'A', 'E']
  );

  // Non-contiguous selection {A, C} dropped at the placeholder between C and D.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([chipNode('A'), chipNode('B'), chipNode('C'), globalThis.pageChipPlaceholderEl, chipNode('D')]), ['A', 'C']),
    ['B', 'A', 'C', 'D']
  );

  // Unselected row dragged while others are selected: only the dragged row moves.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([chipNode('A'), chipNode('B'), chipNode('C'), globalThis.pageChipPlaceholderEl, chipNode('D')]), ['A']),
    ['B', 'C', 'A', 'D']
  );

  // Batch containing a row foreign to this list (cross-card selection dropped
  // on the source card): the foreign row is ignored, the rest reorders.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([chipNode('A'), chipNode('B'), globalThis.pageChipPlaceholderEl, chipNode('C')]), ['B', 'X']),
    ['A', 'B', 'C']
  );

  // Dragged chip sits later in the DOM than the placeholder.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([globalThis.pageChipPlaceholderEl, chipNode('A'), chipNode('B'), chipNode('C'), chipNode('D'), chipNode('E')]), ['C', 'D']),
    ['C', 'D', 'A', 'B', 'E']
  );

  // Drop at the bottom of a card with collapsed overflow rows: the placeholder
  // sits right before the collapsed block (index 8), so the batch lands as the
  // last VISIBLE row and must not fall into the collapsed section.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  assert.deepEqual(
    fn(list([chipNode('c1'), chipNode('c2'), chipNode('c3'), chipNode('c4'), chipNode('c5'), chipNode('c6'), chipNode('c7'), chipNode('c8'), globalThis.pageChipPlaceholderEl, chipNode('c9'), chipNode('c10')]), ['c1']),
    ['c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c1', 'c9', 'c10']
  );
});

test('buildBatchOrderedIdsFromList ignores non-chip children when computing the drop index', () => {
  const fn = new Function(`${extractFn(runtimeJs, 'buildBatchOrderedIdsFromList')}\nreturn buildBatchOrderedIdsFromList;`)();
  // A card with an overflow "+N more" row (no chipSortId) between A and the
  // placeholder; dropping B after the overflow row must land B between the
  // overflow row and C, not after C.
  const overflow = { dataset: {} };
  globalThis.pageChipPlaceholderEl = placeholderNode();
  const list = { children: [chipNode('A'), overflow, globalThis.pageChipPlaceholderEl, chipNode('B'), chipNode('C')] };
  assert.deepEqual(fn(list, ['B']), ['A', 'B', 'C']);
});

test('sleepTabsByIds classifies stale, active, failed and discarded tabs (C4)', async () => {
  const fn = new Function(`${extractFn(runtimeJs, 'sleepTabsByIds')}\nreturn sleepTabsByIds;`)();
  globalThis.chrome = {
    tabs: {
      get: async (id) => id === 1 ? { id: 1, active: false } : id === 2 ? { id: 2, active: true } : id === 3 ? { id: 3, active: false } : null,
    },
  };
  globalThis.discardTab = async (id) => id === 1;
  globalThis.rememberSleepTabReplacementFallback = () => {};
  const result = await fn([1, 2, 3, 4], { skipActive: true });
  assert.equal(result.discarded, 1);
  assert.equal(result.skippedActive, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.stale, 1);
  delete globalThis.chrome;
  delete globalThis.discardTab;
  delete globalThis.rememberSleepTabReplacementFallback;
});

test('closeTabsSafely keeps every window last tab and tolerates vanished ids (C4)', async () => {
  const fn = new Function(`${extractFn(runtimeJs, 'closeTabsSafely')}\nreturn closeTabsSafely;`)();
  const removed = [];
  globalThis.queryTabsForDashboardWindow = async () => [
    { id: 1, windowId: 7 },
    { id: 2, windowId: 7 },
    { id: 3, windowId: 8 },
  ];
  globalThis.ensureWindowsKeepLastTab = (allTabs, toCloseIds) => {
    const toClose = new Set(toCloseIds);
    const byWindow = new Map();
    for (const t of allTabs) {
      if (!byWindow.has(t.windowId)) byWindow.set(t.windowId, []);
      byWindow.get(t.windowId).push(t.id);
    }
    for (const ids of byWindow.values()) {
      if (ids.length && ids.every(id => toClose.has(id))) {
        toClose.delete(ids[0]);
      }
    }
    return [...toClose];
  };
  globalThis.chrome = { tabs: { remove: async (id) => removed.push(id) } };
  globalThis.playCloseSound = () => {};
  const result = await fn([1, 2, 3]);
  assert.equal(result.closedCount, 1);
  assert.deepEqual(removed, [2]);
  delete globalThis.queryTabsForDashboardWindow;
  delete globalThis.ensureWindowsKeepLastTab;
  delete globalThis.chrome;
  delete globalThis.playCloseSound;
});

// ---------------------------------------------------------------------------
// Behavioral: buildCrossGroupTargetOrder
// ---------------------------------------------------------------------------
test('buildCrossGroupTargetOrder moves the whole batch contiguously without duplicates', () => {
  const fn = new Function(`${extractFn(runtimeJs, 'buildCrossGroupTargetOrder')}\nreturn buildCrossGroupTargetOrder;`)();

  // Target card already contains X (a selected row of this card); batch
  // [B, X] dropped between A and D must land as one contiguous block.
  globalThis.pageChipPlaceholderEl = placeholderNode();
  const list = { children: [chipNode('A'), globalThis.pageChipPlaceholderEl, chipNode('X'), chipNode('D')] };
  assert.deepEqual(fn(list, ['B', 'X']), ['A', 'B', 'X', 'D']);

  // Batch appended at the end when there is no placeholder.
  globalThis.pageChipPlaceholderEl = null;
  assert.deepEqual(fn({ children: [chipNode('A'), chipNode('D')] }, ['B', 'X']), ['A', 'D', 'B', 'X']);

  // Non-chip children before the placeholder must not skew the insert index.
  const overflow = { dataset: {} };
  globalThis.pageChipPlaceholderEl = placeholderNode();
  const list2 = { children: [chipNode('A'), overflow, globalThis.pageChipPlaceholderEl, chipNode('X'), chipNode('D')] };
  assert.deepEqual(fn(list2, ['B', 'X']), ['A', 'B', 'X', 'D']);
});

// ---------------------------------------------------------------------------
// Behavioral: normalizeGroupTabOrderState keeps the first occurrence
// ---------------------------------------------------------------------------
test('normalizeGroupTabOrderState dedupes keeping the first occurrence', () => {
  const fn = new Function(`${extractFn(runtimeJs, 'normalizeGroupTabOrderState')}\nreturn normalizeGroupTabOrderState;`)();
  assert.deepEqual(fn({ g: ['A', 'B', 'X', 'X', 'D'] }).g, ['A', 'B', 'X', 'D']);
});

// ---------------------------------------------------------------------------
// Behavioral: getMovingPageChipIds — snapshot preference + visual DOM order
// ---------------------------------------------------------------------------
test('getMovingPageChipIds prefers the drag-start snapshot and keeps visual order', () => {
  // Stub `document` with two cards: card1 [A, B, C], card2 [X].
  const fakeDocument = {
    querySelectorAll: () => [
      { querySelectorAll: () => [chipNode('A'), chipNode('B'), chipNode('C')] },
      { querySelectorAll: () => [chipNode('X')] },
    ],
  };
  const fn = new Function(
    `${extractFn(runtimeJs, 'orderChipIdsByDom')}\n${extractFn(runtimeJs, 'getMovingPageChipIds')}\nreturn getMovingPageChipIds;`
  )();

  globalThis.document = fakeDocument;

  // No snapshot: dragged row is selected -> whole selection, in DOM order even
  // if the user toggled rows in a different order (X toggled first).
  globalThis.pageChipDragState = null;
  globalThis.selectedPageChipIds = new Set(['X', 'B']);
  globalThis.draggedPageChipId = 'B';
  assert.deepEqual(fn(), ['B', 'X']);

  // No snapshot: dragged row not selected -> only the dragged row.
  globalThis.draggedPageChipId = 'A';
  assert.deepEqual(fn(), ['A']);

  // Snapshot wins even when the live selection changed mid-drag (Escape).
  globalThis.pageChipDragState = { movingChipIds: ['B', 'C'] };
  globalThis.selectedPageChipIds = new Set();
  globalThis.draggedPageChipId = 'B';
  assert.deepEqual(fn(), ['B', 'C']);
});

// ---------------------------------------------------------------------------
// Source contracts for the flow-level fixes (would regress silently otherwise)
// ---------------------------------------------------------------------------
test('same-group reorder commits use the drag-start snapshot, not the live selection', () => {
  assert.match(runtimeJs, /if \(targetGroupKey && targetGroupKey === sourceGroupKey && targetListEl\) \{[\s\S]{0,400}const movingIds = getMovingPageChipIds\(\);\s*const orderIds = buildBatchOrderedIdsFromList\(targetListEl, movingIds\);/);
});

test('Escape cancels an in-flight drag before clearing the selection', () => {
  assert.match(runtimeJs, /if \(e\.key !== 'Escape'\) return;[\s\S]{0,300}if \(pageChipCommitInFlight\) return;[\s\S]{0,200}if \(draggedPageChipId && pageChipDragState\) \{\s*clearPageChipDragState\(\{ removeNode: false \}\);/);
});

test('handle press that never moved toggles; completed drags are never clicks', () => {
  assert.match(runtimeJs, /if \(!pageChipDragState\.moved && finalDistance < 4\) \{/);
});

test('whole-row drag: the row body arms the same drag as the handle', () => {
  // The handle is the visible grip, but a press anywhere on the row body
  // arms the drag too — no need to aim for the 30px grip.
  assert.match(runtimeJs, /if \(chipItem && !chipAction && e\.button === 0\) \{/);
  assert.match(runtimeJs, /const dragHandleEl = chipHandle \|\| item;/);
  assert.match(runtimeJs, /originatedFromHandle: Boolean\(chipHandle\),/);
});

test('a completed drag suppresses the click that follows it', () => {
  // The click dispatched right after pointerup must not activate the tab; the
  // suppression is set synchronously in pointerup, before the async commit.
  assert.match(runtimeJs, /suppressPageChipClickUntil = Date\.now\(\) \+ 250;\s*updateDraggedPageChipPosition\(e\.clientX, e\.clientY\);/);
});

test('multi-select mode: clicking a row toggles it instead of activating the tab', () => {
  // While a selection exists, focus-tab becomes a toggle: the row body never
  // jumps to the tab in batch mode.
  assert.match(runtimeJs, /if \(action === 'focus-tab'\) \{/);
  assert.match(runtimeJs, /if \(selectedPageChipIds\.size > 0\) \{\s*if \(key\) \{[\s\S]{0,300}if \(e\.shiftKey && pageChipSelectionAnchorId\) \{\s*selectPageChipRange\(key, pageChipSelectionAnchorId\);\s*\} else \{\s*togglePageChipSelection\(key\);/);
  // A plain body click (no selection yet) stays a click and activates the tab.
  assert.match(runtimeJs, /const tabUrl = actionEl\.dataset\.tabUrl;\s*const tabId = actionEl\.dataset\.tabId \|\| '';\s*if \(tabUrl \|\| tabId\) await focusTab\(tabUrl, tabId\);/);
  // Body presses only toggle on click while a selection is active.
  assert.match(runtimeJs, /const toggleAsClick = pageChipDragState\.originatedFromHandle\s*\|\| selectedPageChipIds\.size > 0\s*\|\| e\.shiftKey;/);
  // Deselecting the last row must not make the follow-up click jump to it;
  // the guard checks key + window only (no keydown bypass — row bodies are
  // not keyboard-focusable, so a recent keydown must not re-toggle the row).
  assert.match(runtimeJs, /const toggleGuardHit = Boolean\(key\)\s*&& pageChipPointerToggleGuard\.key === key\s*&& Date\.now\(\) < pageChipPointerToggleGuard\.until;\s*if \(toggleGuardHit\) return;/);
  assert.doesNotMatch(runtimeJs, /toggleGuardHit = Boolean\(key\)[\s\S]{0,2000}(Date\.now\(\) - pageChipLastKeydownAt > 120)/);
});

test('section header above all cards adds global close-duplicates action', () => {
  // buildOpenTabsSectionActions drives both render paths of the open-tabs
  // section header; close-duplicates appears only while some card-visible URL
  // is duplicated anywhere in the window (getRealTabs scope — internal pages
  // and the dashboard's own new-tab page never inflate the count).
  assert.match(runtimeJs, /function buildOpenTabsSectionActions\(\) \{[\s\S]{0,500}const counts = \{\};\s*for \(const tab of getRealTabs\(\)\) \{[\s\S]{0,200}const dupeUrls = Object\.entries\(counts\)\s*\.filter\(\(\[, c\]\) => c > 1\)/);
  assert.match(runtimeJs, /data-action="dedup-keep-one" data-dupe-urls="\$\{dupeUrlsEncoded\}"/);
  assert.match(runtimeJs, /openTabsSectionCount\.innerHTML = buildOpenTabsSectionActions\(\);/);
});

test('every re-render re-syncs the batch bar so the header title stays consistent', () => {
  // renderOpenTabsArea ends by re-applying the selection classes, which also
  // re-runs syncPageChipBatchBar — a full refresh while rows are selected
  // restores the "N selected" title instead of leaving it on "Open tabs".
  assert.match(runtimeJs, /\/\/ Re-apply the selection highlight and prune ids whose rows are gone; this[\s\S]{0,400}refreshPageChipSelectionClasses\(\);/);
});

test('close-single-tab tolerates a tab that vanished before the click', () => {
  // removeOpenTabByIdOrUrl wraps chrome.tabs.remove in try/catch so a stale id
  // cannot produce an unhandled rejection that skips the toast/animation.
  assert.match(runtimeJs, /async function removeOpenTabByIdOrUrl\(tabId, tabUrl\) \{[\s\S]{0,200}try \{[\s\S]{0,120}await chrome\.tabs\.remove\(numericTabId\);[\s\S]{0,80}\} catch \{\s*\/\* tab already gone[\s\S]{0,80}return null;/);
});

test('close-duplicates keeps every window\'s last tab like the other close paths', () => {
  // closeDuplicatesByUrls routes removals through closeTabsSafely, which uses
  // ensureWindowsKeepLastTab, so deduplication can never close a window (or,
  // for the last window, Chrome).
  assert.match(runtimeJs, /async function closeTabsSafely\(tabIds,\s*\{ playSound = true \} = \{\}\) \{[\s\S]{0,400}const safeToClose = ensureWindowsKeepLastTab\(allTabs, tabIds\);/);
  assert.match(runtimeJs, /async function closeDuplicatesByUrls\(urls,\s*\{ keepOne = true, playSound = true \} = \{\}\) \{/);
  assert.match(runtimeJs, /return closeTabsSafely\(toClose, \{ playSound \}\);/);
});

test('the card-header actions wrapper left no orphaned .actions CSS rule', () => {
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.doesNotMatch(css, /\.actions\s*\{/);
});

test('sleep/discard failures reset the refresh suppression window (C8)', () => {
  // Every path that raises __suppressAutoRefreshUntil must reset it before an
  // early return, or the next 2s of auto-refresh are silently dropped.
  const suppressSets = (runtimeJs.match(/window\.__suppressAutoRefreshUntil = Date\.now\(\) \+ 2000;/g) || []).length;
  const resets = (runtimeJs.match(/window\.__suppressAutoRefreshUntil = 0;/g) || []).length;
  assert.ok(suppressSets >= 4, `expected >=4 suppress sets, got ${suppressSets}`);
  assert.ok(resets >= 4, `expected >=4 resets, got ${resets}`);
  // Failed single-tab discard resets.
  assert.match(runtimeJs, /if \(failed > 0 \|\| discarded === 0\) \{\s*window\.__suppressAutoRefreshUntil = 0;/);
  // Failed group/all sleep resets.
  assert.match(runtimeJs, /if \(discarded === 0\) \{\s*window\.__suppressAutoRefreshUntil = 0;/);
});

test('an invalidated extension context recovers by reloading the page once', () => {
  // Extension reload/update while the dashboard is open makes every chrome.*
  // call throw "Extension context invalidated". The refresh catch detects it
  // and reloads the page once so it rebinds to the live context.
  assert.match(runtimeJs, /function isExtensionContextInvalidated\(err\) \{[\s\S]{0,200}\/Extension context invalidated\/i/);
  assert.match(runtimeJs, /let extensionContextInvalidatedHandled = false;[\s\S]{0,200}if \(extensionContextInvalidatedHandled\) return;[\s\S]{0,250}location\.reload\(\);/);
  assert.match(runtimeJs, /console\.warn\('\[tab-harbor\] Failed to refresh dashboard:', err\);\s*if \(isExtensionContextInvalidated\(err\)\) recoverFromInvalidatedExtensionContext\(\);/);
  // User-triggered chrome calls after invalidation reject too — the global
  // unhandled-rejection net routes them to the same single recovery.
  assert.match(runtimeJs, /window\.addEventListener\('unhandledrejection', \(event\) => \{[\s\S]{0,200}isExtensionContextInvalidated\(event\?\.reason\)\) recoverFromInvalidatedExtensionContext\(\);/);
});

test('pointerup parks the placeholder at the release point (fast-flick fix)', () => {
  assert.match(runtimeJs, /if \(!stickyIsNonSource\) \{\s*(?:\/\/[^\n]*\n\s*)*previewPageChipOrder\(e\.clientX, e\.clientY\);/);
});

test('dragging a tab chip near the top/bottom edge auto-scrolls the page', () => {
  assert.match(runtimeJs, /const PAGE_CHIP_EDGE_SCROLL_ZONE = 64;/);
  assert.match(runtimeJs, /function stopPageChipAutoScroll\(\) \{/);
  assert.match(runtimeJs, /function updatePageChipAutoScroll\(clientX, clientY\) \{/);
  assert.match(runtimeJs, /window\.scrollBy\(0, delta\);/);
  assert.match(runtimeJs, /previewPageChipOrder\(x, y\);/);
  assert.match(runtimeJs, /function clearPageChipDragState\(\{ removeNode = false \} = \{\}\) \{\s*stopPageChipAutoScroll\(\);/);
  assert.match(runtimeJs, /pageChipDragState\.lastClientX = e\.clientX;\s*pageChipDragState\.lastClientY = e\.clientY;/);
  assert.match(runtimeJs, /previewPageChipOrder\(e\.clientX, e\.clientY\);\s*updatePageChipAutoScroll\(e\.clientX, e\.clientY\);/);
  assert.match(runtimeJs, /async function finishPageChipDrag\(\) \{\s*if \(!draggedPageChipId \|\| !pageChipDragState\) return false;[\s\S]{0,160}stopPageChipAutoScroll\(\);/);
});

test('chip drags refuse a second pointer (re-entrancy guard)', () => {
  assert.match(runtimeJs, /if \(pageChipDragState \|\| draggedPageChipId\) return;/);
});

test('selection state is exposed via aria-pressed on the handle', () => {
  assert.match(runtimeJs, /handle\.setAttribute\('aria-pressed', selected \? 'true' : 'false'\)/);
  assert.match(runtimeJs, /data-chip-drag-handle="tab" aria-pressed="\$\{isSelected \? 'true' : 'false'\}"/);
  assert.match(runtimeJs, /runtimeT\('dragReorderTabSelect'\)/);
});

test('cross-group order builder removes batch rows from the existing order before inserting', () => {
  assert.match(runtimeJs, /\.filter\(id => !movingSet\.has\(id\)\)/);
  assert.match(runtimeJs, /const movingSet = new Set\(\(movingIds \|\| \[\]\)\.map\(String\)\.filter\(Boolean\)\);[\s\S]{0,400}\.filter\(id => !movingSet\.has\(id\)\)/);
});

test('moving set is ordered by visual DOM position', () => {
  assert.match(runtimeJs, /function orderChipIdsByDom\(ids\) \{/);
  assert.match(runtimeJs, /return orderChipIdsByDom\(ids\);/);
});

test('stale selection ids are pruned and the batch bar follows the selection', () => {
  assert.match(runtimeJs, /for \(const id of selectedPageChipIds\) \{\s*if \(!seen\.has\(id\)\) \{\s*selectedPageChipIds\.delete\(id\);\s*if \(pageChipSelectionAnchorId === id\) pageChipSelectionAnchorId = '';/);
  assert.match(runtimeJs, /function clearPageChipSelection\(\) \{\s*selectedPageChipIds\.clear\(\);\s*pageChipSelectionAnchorId = '';/);
  assert.match(runtimeJs, /function syncPageChipBatchBar\(\) \{/);
  assert.match(runtimeJs, /function selectPageChipRange\(targetId, anchorId\) \{/);
});

test('keyboard activation toggles selection; pointer clicks stay on the pointerup path', () => {
  assert.match(runtimeJs, /if \(e\.detail === 0 && !\(draggedPageChipId && pageChipDragState\)\) \{/);
});

test('batch actions run in user order: clear, dedup, sleep, save, close', () => {
  // The bar renders left-to-right: clear selection, close selected
  // duplicates, sleep (conditional), save, close.
  const barHtml = runtimeJs.match(/bar\.innerHTML = `([\s\S]*?)`;/)?.[1] || '';
  const order = [
    'clear-chip-selection',
    'batch-dedup-selection',
    'batch-discard-tabs',
    'batch-save-session',
    'batch-close-tabs',
  ];
  let cursor = 0;
  for (const action of order) {
    const idx = barHtml.indexOf(`data-action="${action}"`);
    assert.ok(idx !== -1, `missing batch action ${action}`);
    assert.ok(idx >= cursor, `batch action ${action} out of order`);
    cursor = idx;
  }
  // Every batch action is an icon button with a themed tooltip, matching the
  // section-header icon actions (aria-label + data-tooltip + inline SVG).
  assert.match(runtimeJs, /data-action="batch-close-tabs" aria-label="\$\{runtimeT \? runtimeT\('batchCloseTabs'\) : 'Close selected'\}" data-tooltip="\$\{runtimeT \? runtimeT\('batchCloseTabs'\) : 'Close selected'\}">\$\{ICONS\.close\}/);
  assert.match(runtimeJs, /data-action="batch-discard-tabs" aria-label="\$\{runtimeT \? runtimeT\('batchSleepTabs'\) : 'Sleep selected'\}" data-tooltip="\$\{runtimeT \? runtimeT\('batchSleepTabs'\) : 'Sleep selected'\}">\$\{ICONS\.moon\}/);
  assert.match(runtimeJs, /data-action="batch-dedup-selection" aria-label="\$\{runtimeT \? runtimeT\('batchCloseDuplicates'\) : 'Close selected duplicates'\}" data-tooltip="\$\{runtimeT \? runtimeT\('batchCloseDuplicates'\) : 'Close selected duplicates'\}">\$\{ICONS\.closeDuplicates\}/);
  assert.match(runtimeJs, /data-action="batch-save-session" aria-label="\$\{runtimeT \? runtimeT\('batchSaveSession'\) : 'Save session'\}" data-tooltip="\$\{runtimeT \? runtimeT\('batchSaveSession'\) : 'Save session'\}">\$\{ICONS\.archive\}/);
  assert.match(runtimeJs, /data-action="clear-chip-selection" aria-label="\$\{runtimeT \? runtimeT\('batchClearSelection'\) : 'Clear selection'\}" data-tooltip="\$\{runtimeT \? runtimeT\('batchClearSelection'\) : 'Clear selection'\}">\$\{ICONS\.deselect\}/);
  assert.match(runtimeJs, /openSessionPickerForTabs\(tabIds, 'selected'\)/);
  // The batch buttons are 30px icon buttons with tooltips, and their tooltips
  // are registered in the shared tooltip CSS (hover + focus-visible).
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.page-chip-batch-action \[data-tooltip\]::after,|\.page-chip-batch-action\[data-tooltip\]::after,/);
  assert.match(css, /\.page-chip-batch-action\[data-tooltip\]:hover::after,/);
  assert.match(css, /\.page-chip-batch-action svg \{\s*width: 14px;\s*height: 14px;/);
});

test('batch dedup closes duplicates inside the selection only, keeping one per URL', () => {
  // The handler scopes dedup to the selected tab ids (getTabsByIds), keeps the
  // active copy, and routes removals through ensureWindowsKeepLastTab.
  assert.match(runtimeJs, /if \(action === 'batch-dedup-selection'\) \{/);
  assert.match(runtimeJs, /const tabIds = getSelectedBatchTabIds\(\);/);
  assert.match(runtimeJs, /const \{ closedCount, closedTabIds \} = await closeDuplicatesInSelection\(tabIds\);/);
  assert.match(runtimeJs, /const chipTabIds = getPageChipTabIdMap\(\);/);
  assert.match(runtimeJs, /const keptChipIds = \[\.\.\.selectedPageChipIds\]\.filter\(chipId => \{/);
  assert.match(runtimeJs, /await finishBatchAction\(\{ keptChipIds \}\)/);
  assert.match(runtimeJs, /toastBatchClosedDuplicates', \{ count: closedCount \}\)/);
  assert.match(runtimeJs, /toastBatchNoDuplicates/);
  const i18nJs = fs.readFileSync(path.join(__dirname, 'i18n.js'), 'utf8');
  assert.match(i18nJs, /batchCloseDuplicates: 'Close selected duplicates'/);
  assert.match(i18nJs, /batchCloseDuplicates: '关闭选中重复标签'/);
  assert.match(i18nJs, /toastBatchClosedDuplicates: 'Closed \{count\} duplicate tabs'/);
  assert.match(i18nJs, /toastBatchClosedDuplicates: '已关闭 \{count\} 个重复标签页'/);
  assert.match(i18nJs, /toastBatchNoDuplicates: 'No duplicate tabs in selection'/);
  assert.match(i18nJs, /toastBatchNoDuplicates: '所选标签页中没有重复'/);
});

test('batch close never closes a window\'s last tab', () => {
  assert.match(runtimeJs, /async function closeTabsSafely\(tabIds,\s*\{ playSound = true \} = \{\}\) \{[\s\S]{0,400}const allTabs = await queryTabsForDashboardWindow\(\);\s*const safeToClose = ensureWindowsKeepLastTab\(allTabs, tabIds\);/);
  assert.match(runtimeJs, /if \(closedCount > 0 && playSound\) playCloseSound\(\);/);
});

test('finishBatchAction syncs selection UI and always resets the refresh suppression', () => {
  // The batch bar/highlight must update immediately (not only after render),
  // and the suppression window must be closed even if renderDashboard rejects.
  assert.match(runtimeJs, /refreshPageChipSelectionClasses\(\);\s*try \{[\s\S]{0,200}await renderDashboard\(\);\s*updateBackToTopVisibility\(\);\s*\} finally \{\s*window\.__suppressAutoRefreshUntil = 0;\s*\}/);
});

test('persisted group order never stores __chrome_group__ keys', () => {
  const fn = new Function(`${extractFn(runtimeJs, 'buildPersistentGroupOrderReplacingKey')}\nreturn buildPersistentGroupOrderReplacingKey;`)();
  globalThis.domainGroups = [
    { domain: 'github.com' },
    { domain: '__chrome_group__:1' },
    { domain: '__session_group__:abc' },
  ];
  // Replacing a normal key keeps non-chrome keys and inserts the replacement.
  assert.deepEqual(fn('news.ycombinator.com', 'github.com'), ['news.ycombinator.com', '__session_group__:abc']);
  // A chrome replacement key is never persisted into the durable order, and
  // the replaced non-chrome key stays in the order.
  assert.deepEqual(fn('__chrome_group__:2', 'github.com'), ['github.com', '__session_group__:abc']);
  delete globalThis.domainGroups;
});

test('saveGroupOrder filters chrome-group keys and loadGroupOrder cleans legacy residue', () => {
  // C23: the single storage entry point must never write session-local Chrome
  // group ids into the durable card order, and a pre-filter residue must be
  // cleaned on load.
  assert.match(runtimeJs, /const chromeKey = \/\^__chrome_group__:/);
  assert.match(runtimeJs, /const cleanSessionOrder = \(nextState\?\.sessionOrder \|\| \[\]\)\.map\(String\)\.filter\(key => key && !chromeKey\.test\(key\)\);/);
  assert.match(runtimeJs, /if \(cleanSessionOrder\.length !== \(groupOrderState\.sessionOrder \|\| \[\]\)\.length/);
});

test('batch sleep distinguishes failed from skipped-active tabs', () => {
  assert.match(runtimeJs, /if \(discarded > 0\) \{[\s\S]{0,300}showToast\(runtimeT \? runtimeT\('toastTabsDiscarded', \{ count: discarded \}\)[\s\S]{0,200}toastTabDiscardFailed[\s\S]{0,300}toastBatchSleepNone/);
  // Batch sleep keeps the selection on every selected chip that is still open,
  // matching the dedup behavior (stale ids are pruned by the re-render). It
  // resolves through the DOM so chip sort ids from every card are preserved.
  assert.match(runtimeJs, /function getPageChipTabIdMap\(\) \{/);
  assert.match(runtimeJs, /const chipTabIds = getPageChipTabIdMap\(\);/);
  assert.match(runtimeJs, /const tabIds = \[\.\.\.selectedPageChipIds\]\s*\.map\(chipId => chipTabIds\.get\(String\(chipId\)\)\)\s*\.filter\(tabId => tabId != null\);/);
  assert.match(runtimeJs, /const \{ discarded, failed, skippedActive, stale, resultsByTabId \} = await sleepTabsByIds\(tabIds, \{ skipActive: true \}\);/);
  assert.match(runtimeJs, /const keptChipIds = \[\.\.\.selectedPageChipIds\]\.filter\(chipId => \{/);
  assert.match(runtimeJs, /await finishBatchAction\(\{ keptChipIds \}\)/);
});

test('sleeping a stale (ghost) chip re-renders instead of silently corrupting grouping', () => {
  // sleepTabsByIds detects a tab id that no longer exists in Chrome via a live
  // chrome.tabs.get and counts it as stale; the per-chip handler re-renders to
  // drop the ghost row and prune its dangling assignment.
  assert.match(runtimeJs, /async function sleepTabsByIds\(tabIds,\s*\{ skipActive = true \} = \{\}\) \{/);
  assert.match(runtimeJs, /const tasks = \(tabIds \|\| \[\]\)\.map\(async \(rawTabId\) => \{/);
  assert.match(runtimeJs, /const settled = await Promise\.all\(tasks\);/);
  assert.match(runtimeJs, /if \(stale > 0\) \{\s*(?:\/\/[^\n]*\n\s*)*await fetchOpenTabs\(\);\s*await loadSessionGroups\(getOpenTabIdsForSessionPruning\(\)\);\s*await renderDashboard\(\);\s*updateBackToTopVisibility\(\);\s*window\.__suppressAutoRefreshUntil = 0;\s*showToast\(runtimeT \? runtimeT\('toastTabAlreadyClosed'\)/);
  // Batch sleep uses the same helper and keeps only chips whose tab id is in
  // resultsByTabId (stale ids are excluded by the helper).
  assert.match(runtimeJs, /const \{ discarded, failed, skippedActive, stale, resultsByTabId \} = await sleepTabsByIds\(tabIds, \{ skipActive: true \}\);/);
  assert.match(runtimeJs, /} else if \(stale > 0\) \{\s*showToast\(runtimeT \? runtimeT\('toastTabAlreadyClosed'\) : 'Tab already closed'\);/);
});

test('duplicate cleanup is one visible text button beside the group title', () => {
  assert.match(runtimeJs, /const dupeBadge = hasDupes\s+\? `<button class="duplicate-count-action" type="button" data-action="dedup-keep-one"/);
  assert.match(runtimeJs, /const dedupButton = '';/);
  assert.match(runtimeJs, /<div class="mission-actions">\s*\$\{dedupButton\}\s*\$\{sleepControlEnabled && hasSleepableTabs \? `/);
});

test('duplicate action reuses the icon-button style of sleep/save/close', () => {
  const helperJs = fs.readFileSync(path.join(__dirname, 'ui-helpers.js'), 'utf8');
  assert.match(helperJs, /closeDuplicates: `<svg[\s\S]*<\/svg>`/);
});

test('the group sleep button hides when no tab in the card can be slept', () => {
  // Behavioral: render real cards with the row-level sleep rule mirrored —
  // a row offers sleep only when its tab is awake, background and
  // materialized, so an all-asleep (or all-active) card loses the header
  // moon button exactly like its rows lose their own sleep indicators.
  const fn = new Function(`
    const expandedPageChipGroupKeys = new Set();
    const groupRenameEditorState = null;
    const selectedPageChipIds = new Set();
    // Declared-but-null so the guarded fallbacks in the renderer kick in.
    const runtimeT = null;
    const runtimeEscapeHtml = null;
    const runtimeEscapeHtmlAttribute = null;
    let sleepControlEnabled = true;
    const CHROME_GROUP_COLOR_MAP = {};
    const ICONS = { moon: '<i>moon</i>', archive: '<i>arch</i>', close: '<i>close</i>', mergeGroup: '<i>merge</i>', closeDuplicates: '<i>dedup</i>' };
    function getStableGroupId(key) { return 'stable-' + key; }
    function getGroupDisplayLabel(group) { return group.label || group.domain; }
    function getOrderedUniqueTabsForGroup(group) { return group.tabs; }
    function cleanTitle(title) { return title; }
    function smartTitle(title) { return title; }
    function stripTitleNoise(title) { return title; }
    function getPrimaryTabOrderToken(tab) { return String(tab.id); }
    function runtimeGetIconSources() { return { sources: [], hostname: '' }; }
    function runtimeGetFallbackLabel(label) { return label; }
    ${extractFn(runtimeJs, 'buildOverflowChips')}
    ${extractFn(runtimeJs, 'buildPageChipHtml')}
    ${extractFn(runtimeJs, 'renderDomainCard')}
    return renderDomainCard;
  `)();

  const awake = { id: 1, url: 'https://a.test/x', title: 'A', windowId: 1, discarded: false, active: false };
  const asleep = { id: 2, url: 'https://b.test/x', title: 'B', windowId: 1, discarded: true, active: false };
  const active = { id: 3, url: 'https://c.test/x', title: 'C', windowId: 1, discarded: false, active: true };
  const cardOf = tabs => fn({ domain: 'a.test', label: 'A', tabs });

  // At least one sleepable tab: the header moon button is present.
  assert.match(cardOf([awake, asleep]), /data-action="sleep-domain-tabs"/);
  // Every tab asleep: the moon button hides, exactly like the rows' own
  // sleep indicators do.
  assert.doesNotMatch(cardOf([asleep, { ...asleep, id: 4 }]), /data-action="sleep-domain-tabs"/);
  // Active tabs are not sleepable either (same rule as the rows): an
  // active + asleep card has nothing left to sleep and hides the button.
  assert.doesNotMatch(cardOf([active, asleep]), /data-action="sleep-domain-tabs"/);
  // Sleeping rows keep rendering (with the discarded style) when the header
  // button is hidden.
  const allAsleepCard = cardOf([asleep]);
  assert.match(allAsleepCard, /page-chip--discarded/);
});

test('per-chip duplicate count badges are not rendered', () => {
  // The "(Nx)" text badge on duplicated rows is gone; the duplicate detection
  // (card badge, dedup action, border highlight) stays.
  assert.doesNotMatch(runtimeJs, /chip-dupe-badge/);
  assert.doesNotMatch(runtimeJs, /dupeTag/);
  assert.match(runtimeJs, /\$\{count > 1 \? ' chip-has-dupes' : ''\}/);
});

test('the bottom of the tab list keeps the same hairline as the middle rows', () => {
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.page-chip \{\s*[\s\S]{0,200}border-bottom: 1px solid rgba\(154, 145, 138, 0\.12\);/);
  assert.doesNotMatch(css, /\.page-chip:last-child,[\s\S]*\.page-chip-overflow \{\s*border-bottom: none;/);
});

test('touch/pen synthesized clicks do not double-toggle the row', () => {
  assert.match(runtimeJs, /let pageChipPointerToggleGuard = \{ key: '', until: 0 \};/);
  assert.match(runtimeJs, /pageChipPointerToggleGuard = \{ key: String\(draggedPageChipId \|\| ''\), until: Date\.now\(\) \+ 400 \};/);
  assert.match(runtimeJs, /if \(pageChipPointerToggleGuard\.key === key[\s\S]{0,200}Date\.now\(\) - pageChipLastKeydownAt > 120\) return;/);
  assert.match(runtimeJs, /pageChipLastKeydownAt = Date\.now\(\);/);
});

test('batch drag badge counts only rows that will actually reorder on the source group', () => {
  assert.match(runtimeJs, /inListCount = movingIds\.filter\(id => \[\.\.\.listEl\.children\]\.some\(n => String\(n\.dataset\?\.chipSortId \|\| ''\) === String\(id\)\)\)\.length;/);
});

test('selection clears after cross-group moves and new-group creation', () => {
  assert.match(runtimeJs, /logPageChipDragDebug\('finish-group-move', \{ groupKey: movedGroup\.groupKey, groupName: movedGroup\.groupName \}\);\s*(?:\/\/[^\n]*\n\s*)*clearPageChipSelection\(\);/);
  assert.match(runtimeJs, /logPageChipDragDebug\('finish-new-group', \{ groupName: createdGroup\.name \}\);\s*(?:\/\/[^\n]*\n\s*)*clearPageChipSelection\(\);/);
});

test('expanded overflow rows are full rows: handle, sort id, selection, drag', () => {
  assert.match(runtimeJs, /function buildPageChipHtml\(tab, group, urlCounts = \{\}, collapsed = false\) \{/);
  assert.match(runtimeJs, /data-chip-sort-id="\$\{safeSortId\}" data-chip-group-id="\$\{safeGroupId\}"/);
  assert.match(runtimeJs, /const pageChips = orderedTabs\.map\(\(tab, index\) => buildPageChipHtml\(tab, group, urlCounts, index >= 8 && !isOverflowExpanded\)\)\.join\(''\)/);
  // Overflow rows are direct list children collapsed with a CSS class — not a
  // hidden wrapper that would break drag ordering and selection.
  assert.doesNotMatch(runtimeJs, /page-chips-overflow/);
  assert.match(runtimeJs, /\$\{collapsed \? ' page-chip--collapsed' : ''\}/);
});

test('expanded overflow state survives re-renders (drag commits, refreshes)', () => {
  assert.match(runtimeJs, /let expandedPageChipGroupKeys = new Set\(\);/);
  assert.match(runtimeJs, /const isOverflowExpanded = expandedPageChipGroupKeys\.has\(String\(group\.domain\)\);/);
  assert.match(runtimeJs, /\(extraCount > 0 && !isOverflowExpanded \? buildOverflowChips\(extraCount\) : ''\)/);
  assert.match(runtimeJs, /if \(groupKey\) expandedPageChipGroupKeys\.add\(groupKey\);/);
  assert.match(runtimeJs, /for \(const key of expandedPageChipGroupKeys\) \{[\s\S]{0,200}expandedPageChipGroupKeys\.delete\(key\);/);
});

test('expand action reveals collapsed chips as regular list rows', () => {
  assert.match(runtimeJs, /if \(action === 'expand-chips'\) \{[\s\S]{0,300}const collapsed = cardEl \? \[\.\.\.cardEl\.querySelectorAll\('\.page-chip--collapsed'\)\] : \[\];\s*collapsed\.forEach\(chip => chip\.classList\.remove\('page-chip--collapsed'\)\);/);
});

test('collapsed overflow rows are hidden with CSS only', () => {
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.page-chip--collapsed \{\s*display: none;/);
});

test('drops at the bottom of a card stay in the visible section (overflow fix)', () => {
  // Collapsed rows must never be placeholder insertion candidates, and a drop
  // below the last visible row parks the placeholder before the collapsed block.
  assert.match(runtimeJs, /\[\.\.\.listEl\.querySelectorAll\('\[data-chip-sort-id\]:not\(\.is-dragging\):not\(\.page-chip--collapsed\)'\)\]/);
  assert.match(runtimeJs, /const firstCollapsed = listEl\.querySelector\('\.page-chip--collapsed'\);\s*if \(firstCollapsed\) listEl\.insertBefore\(placeholder, firstCollapsed\);/);
});

test('same-group commit falls back to a re-render when the placeholder is missing', () => {
  assert.match(runtimeJs, /requiresOpenTabsRebuild = !pageChipPlaceholderEl;/);
});

test('dropping outside any target cancels the drag instead of removing rows', () => {
  assert.match(runtimeJs, /logPageChipDragDebug\('finish-dead-zone-cancel', \{ moved \}\);\s*clearPageChipDragState\(\{ removeNode: false \}\);\s*return true;/);
});

test('range selection only walks visible rows (collapsed rows excluded)', () => {
  assert.match(runtimeJs, /const rows = \[\.\.\.card\.querySelectorAll\('\.page-chip\[data-chip-sort-id\]:not\(\.page-chip--collapsed\)'\)\];/);
});

test('Space on a focused handle keeps the native button activation (no keydown preventDefault)', () => {
  assert.match(runtimeJs, /document\.addEventListener\('keydown', \(e\) => \{\s*pageChipLastKeydownAt = Date\.now\(\);\s*if \(e\.key !== 'Escape'\) return;/);
});

test('keyboard expansion hands focus to the first revealed row', () => {
  assert.match(runtimeJs, /if \(e\.detail === 0\) \{\s*const firstHandle = collapsed\[0\]\?\.querySelector\('\[data-chip-drag-handle="tab"\]'\);\s*if \(firstHandle\) firstHandle\.focus\(\);/);
});

// ---------------------------------------------------------------------------
// Audit follow-up (2026-08): behavioral tests for the stale-retry helpers —
// ---------------------------------------------------------------------------
// Audit follow-up: defense-in-depth contracts (C13/C22 + dedup suppression).
// ---------------------------------------------------------------------------

test('every batch handler is guarded by batchActionInFlight and resets it in finally (C22)', () => {
  // Per-handler: the guard sits right before the flag is raised and the body
  // is wrapped in try, so a double-click cannot start a second operation.
  for (const action of ['batch-close-tabs', 'batch-discard-tabs', 'batch-dedup-selection']) {
    assert.match(runtimeJs, new RegExp(
      `if \\(action === '${action}'\\) \\{[\\s\\S]{0,160}if \\(batchActionInFlight\\) return;[\\s\\S]{0,80}batchActionInFlight = true;[\\s\\S]{0,80}try \\{`
    ));
  }
  // Shared shape: every handler's finally resets the flag and the refresh
  // suppression, so even a failed render cannot leave the 2s window open.
  assert.match(runtimeJs, /finally \{\s*batchActionInFlight = false;\s*window\.__suppressAutoRefreshUntil = 0;\s*\}/);
});

test('dedup-keep-one raises the refresh suppression only after the no-op checks', () => {
  // The suppression window must come after the empty checks: an early return
  // can never leak a 2s auto-refresh block.
  assert.match(runtimeJs, /if \(urls\.length === 0\) return;[\s\S]{0,80}window\.__suppressAutoRefreshUntil = Date\.now\(\) \+ 2000;/);
});

test('placeholder rows never render save/close controls and never count as duplicates (C13)', () => {
  assert.match(runtimeJs, /\$\{!isPlaceholder \? `<button class="chip-action chip-session-save"/);
  assert.match(runtimeJs, /\$\{!isPlaceholder \? `<button class="chip-action chip-close"/);
  // urlCounts skips rows without a URL so placeholder rows cannot look
  // duplicated against each other.
  assert.match(runtimeJs, /for \(const tab of tabs\) \{[\s\S]{0,80}if \(!tab\.url\) continue;[\s\S]{0,120}urlCounts\[tab\.url\]/);
});

// ---------------------------------------------------------------------------
// Audit follow-up (2026-08): behavioral tests for the unified close/dedup
// helpers — the URL-matching branches and the keep-one selection were only
// mirrored by regex assertions before.
// ---------------------------------------------------------------------------

test('closeTabsByUrlsSafely matches hostnames, exact URLs and file:// exactly', async () => {
  const fn = new Function(`${extractFn(runtimeJs, 'closeTabsByUrlsSafely')}\nreturn closeTabsByUrlsSafely;`)();
  let captured = null;
  globalThis.runtimeGetCanonicalTabUrl = (url) => url;
  globalThis.getTabCanonicalUrl = (tab) => String(tab?.url || '');
  globalThis.queryTabsForDashboardWindow = async () => [
    { id: 1, windowId: 1, url: 'https://example.com/a' },
    { id: 2, windowId: 1, url: 'https://example.com/b' },
    { id: 3, windowId: 1, url: 'https://other.org/x' },
    { id: 4, windowId: 1, url: 'file:///tmp/note.md' },
    { id: 5, windowId: 1, url: 'https://sub.example.com/c' },
  ];
  globalThis.closeTabsSafely = async (ids) => {
    captured = ids;
    return { closedCount: ids.length, closedTabIds: new Set(ids) };
  };

  // Hostname match is exact (no subdomain folding): example.com covers the
  // two example.com tabs; the subdomain and other hosts stay.
  await fn(['https://example.com/'], { exact: false, playSound: false });
  assert.deepEqual(captured.sort(), [1, 2]);
  // Exact match: only the identical URL.
  captured = null;
  await fn(['https://example.com/a'], { exact: true, playSound: false });
  assert.deepEqual(captured, [1]);
  // file:// URLs are always matched exactly, never by hostname.
  captured = null;
  await fn(['file:///tmp/note.md'], { exact: false, playSound: false });
  assert.deepEqual(captured, [4]);
  // Unparseable input URLs are skipped, nothing closes.
  captured = null;
  await fn(['not a url'], { exact: false, playSound: false });
  assert.deepEqual(captured, []);

  delete globalThis.runtimeGetCanonicalTabUrl;
  delete globalThis.getTabCanonicalUrl;
  delete globalThis.queryTabsForDashboardWindow;
  delete globalThis.closeTabsSafely;
});

test('closeDuplicatesByUrls keeps the active copy when keepOne is set', async () => {
  const fn = new Function(`${extractFn(runtimeJs, 'closeDuplicatesByUrls')}\nreturn closeDuplicatesByUrls;`)();
  let captured = null;
  globalThis.runtimeGetCanonicalTabUrl = (url) => url;
  globalThis.getTabCanonicalUrl = (tab) => String(tab?.url || '');
  globalThis.queryTabsForDashboardWindow = async () => [
    { id: 1, windowId: 1, url: 'https://example.com/x', active: false },
    { id: 2, windowId: 1, url: 'https://example.com/x', active: true },
    { id: 3, windowId: 1, url: 'https://example.com/y', active: false },
  ];
  globalThis.closeTabsSafely = async (ids) => {
    captured = ids;
    return { closedCount: ids.length, closedTabIds: new Set(ids) };
  };

  // keepOne: the active copy (2) survives.
  await fn(['https://example.com/x'], { keepOne: true, playSound: false });
  assert.deepEqual(captured, [1]);
  // keepOne=false: every copy closes.
  captured = null;
  await fn(['https://example.com/x'], { keepOne: false, playSound: false });
  assert.deepEqual(captured.sort(), [1, 2]);
  // No matches → nothing closes.
  captured = null;
  await fn(['https://nowhere.example'], { keepOne: true, playSound: false });
  assert.deepEqual(captured, []);

  delete globalThis.runtimeGetCanonicalTabUrl;
  delete globalThis.getTabCanonicalUrl;
  delete globalThis.queryTabsForDashboardWindow;
  delete globalThis.closeTabsSafely;
});

test('ensureWindowsKeepLastTab never empties a window (real implementation)', () => {
  const fn = new Function(`${extractFn(runtimeJs, 'ensureWindowsKeepLastTab')}\nreturn ensureWindowsKeepLastTab;`)();
  const allTabs = [
    { id: 1, windowId: 7, active: true },
    { id: 2, windowId: 7, active: false },
    { id: 3, windowId: 8, active: false },
  ];
  // Window 7 would lose both tabs: the active one (1) is kept. Window 8's
  // only tab (3) is kept too.
  assert.deepEqual(fn(allTabs, [1, 2, 3]), [2]);
  // A window with tabs outside the close set is not protected: 1 is closable.
  assert.deepEqual(fn(allTabs, [1]), [1]);
  // A single-tab window whose only tab is in the close set is protected.
  assert.deepEqual(fn([{ id: 9, windowId: 9, active: false }], [9]), []);
});

test('saved-session close paths return fulfilled source-tab results without undoing persistence', async () => {
  const fns = new Function(`
    ${extractFn(runtimeJs, 'closeSavedSessionSourceTabs')}
    ${extractFn(runtimeJs, 'saveTabsAsSession')}
    ${extractFn(runtimeJs, 'appendTabsToExistingSavedSession')}
    return { saveTabsAsSession, appendTabsToExistingSavedSession };
  `)();
  const tabs = [
    { id: 11, url: 'https://example.com/a', windowId: 7 },
    { id: 12, url: 'https://example.com/b', windowId: 7 },
  ];
  const originalWarn = console.warn;
  let savedSnapshots = 0;
  let rendered = 0;
  globalThis.getTabGroupLookup = () => new Map();
  globalThis.getTabIdValue = value => Number(value);
  globalThis.runtimeIsRestorableTabUrl = () => true;
  globalThis.runtimeBuildSessionSnapshot = ({ tabs: snapshotTabs }) => ({ id: `snapshot-${++savedSnapshots}`, tabs: snapshotTabs });
  globalThis.runtimeAddSavedTabSession = async snapshot => [snapshot];
  globalThis.runtimeAppendSavedTabSessionTabs = async () => ({ appendedCount: 2, skippedDuplicateCount: 0 });
  globalThis.refreshTabSessionModel = async () => tabs;
  globalThis.getTabsByIds = () => tabs;
  globalThis.renderDashboard = async () => { rendered += 1; };
  globalThis.closeTabsSafely = async () => ({ closedCount: 1, closedTabIds: new Set([12]) });
  console.warn = () => {};

  try {
    const saved = await fns.saveTabsAsSession(tabs, ['11', '12']);
    assert.equal(saved.closedCount, 1);
    assert.deepEqual(saved.closedTabIds, [12], 'the result reports the fulfilled id, not every requested id');
    assert.equal(saved.closeError, false);
    assert.equal(rendered, 1, 'the normal save path still refreshes the dashboard');

    globalThis.closeTabsSafely = async () => { throw new Error('tab query failed'); };
    const savedWithCloseFailure = await fns.saveTabsAsSession(tabs, ['11', '12']);
    assert.equal(savedWithCloseFailure.session.tabs.length, 2, 'storage success remains visible after a close-stage failure');
    assert.equal(savedWithCloseFailure.closedCount, 0);
    assert.deepEqual(savedWithCloseFailure.closedTabIds, []);
    assert.equal(savedWithCloseFailure.closeError, true);

    globalThis.closeTabsSafely = async () => ({ closedCount: 1, closedTabIds: new Set([11]) });
    const appended = await fns.appendTabsToExistingSavedSession('session-1', ['11', '12']);
    assert.equal(appended.closedCount, 1);
    assert.deepEqual(appended.closedTabIds, [11], 'append-existing uses the same fulfilled-result model');
    assert.equal(appended.closeError, false);
  } finally {
    console.warn = originalWarn;
    delete globalThis.getTabGroupLookup;
    delete globalThis.getTabIdValue;
    delete globalThis.runtimeIsRestorableTabUrl;
    delete globalThis.runtimeBuildSessionSnapshot;
    delete globalThis.runtimeAddSavedTabSession;
    delete globalThis.runtimeAppendSavedTabSessionTabs;
    delete globalThis.refreshTabSessionModel;
    delete globalThis.getTabsByIds;
    delete globalThis.renderDashboard;
    delete globalThis.closeTabsSafely;
  }
});

test('a failed sleep refresh cannot prune manual membership or overwrite a newer save', async () => {
  const fns = new Function(`
    let openTabs = [];
    let allOpenTabIds = [];
    let hasAuthoritativeOpenTabsSnapshot = false;
    let sessionGroupsMutationQueue = Promise.resolve();
    const pendingSessionGroupTabReplacementMigrations = new Set();
    let sessionGroupsState = { groups: [], assignments: {} };
    const SESSION_GROUPS_KEY = 'sessionGroups';
    ${extractFn(runtimeJs, 'waitForSessionGroupTabReplacementMigrations')}
    ${extractFn(runtimeJs, 'fetchOpenTabs')}
    ${extractFn(runtimeJs, 'getOpenTabIdsForSessionPruning')}
    ${extractFn(runtimeJs, 'enqueueSessionGroupsMutation')}
    ${extractFn(runtimeJs, 'loadSessionGroups')}
    ${extractFn(runtimeJs, 'saveSessionGroups')}
    ${extractFn(runtimeJs, 'getRealTabs')}
    return {
      fetchOpenTabs,
      getOpenTabIdsForSessionPruning,
      loadSessionGroups,
      saveSessionGroups,
      getRealTabs,
      getSessionGroupsState: () => sessionGroupsState,
    };
  `)();
  const globalNames = [
    'chrome',
    'window',
    'isTabHarborNewTabUrl',
    'getDashboardWindowIdForOpenTabs',
    'runtimeParseSuspendedTabUrl',
    'runtimeGetCanonicalTabUrl',
    'runtimeIsRestorableTabUrl',
    'normalizeSessionGroups',
    'pruneSessionGroups',
  ];
  const previousGlobals = new Map(globalNames.map(name => [name, {
    exists: Object.prototype.hasOwnProperty.call(globalThis, name),
    value: globalThis[name],
  }]));
  const originalWarn = console.warn;
  const clone = value => JSON.parse(JSON.stringify(value));
  const seed = {
    groups: [{ id: 'reading', name: 'Reading', createdAt: '2026-08-17T00:00:00.000Z' }],
    assignments: { 101: 'reading' },
  };
  let persisted = clone(seed);
  let queryTabs = async () => [{
    id: 101,
    url: 'https://example.test/article',
    title: 'Article',
    windowId: 7,
    active: false,
    pinned: false,
    groupId: -1,
    index: 0,
    discarded: false,
  }];
  let writes = 0;
  let deferNextRead = false;
  let resolveDeferredRead;
  let resolveReadStarted;
  let readStarted;

  globalThis.window = { location: { href: 'chrome-extension://test/newtab.html' } };
  // The merged fetchOpenTabs classifies new-tab URLs via this module-scope
  // helper; the extracted Function body references it as a free variable, so
  // the test must provide it on globalThis the same way it provides the other
  // runtime helpers below.
  globalThis.isTabHarborNewTabUrl = url => {
    const raw = String(url || '');
    return raw === 'chrome://newtab/' || raw === 'chrome-extension://test/newtab.html';
  };
  globalThis.getDashboardWindowIdForOpenTabs = async () => 7;
  globalThis.runtimeParseSuspendedTabUrl = () => ({ isSuspended: false, originalUrl: '', title: '' });
  globalThis.runtimeGetCanonicalTabUrl = url => url;
  globalThis.runtimeIsRestorableTabUrl = url => /^https?:/.test(url);
  globalThis.normalizeSessionGroups = normalizeSessionGroups;
  globalThis.pruneSessionGroups = pruneSessionGroups;
  globalThis.chrome = {
    tabs: { query: async () => queryTabs() },
    storage: {
      local: {
        get: async () => {
          const snapshot = clone(persisted);
          if (!deferNextRead) return { sessionGroups: snapshot };
          deferNextRead = false;
          resolveReadStarted();
          return new Promise(resolve => { resolveDeferredRead = () => resolve({ sessionGroups: snapshot }); });
        },
        set: async value => {
          persisted = clone(value.sessionGroups);
          writes += 1;
        },
      },
    },
  };
  console.warn = () => {};

  try {
    await fns.fetchOpenTabs();
    await fns.loadSessionGroups(fns.getOpenTabIdsForSessionPruning());
    assert.deepEqual(persisted, seed, 'the normal authoritative refresh may persist its pruned snapshot');

    queryTabs = async () => { throw new Error('transient tabs query failure'); };
    await fns.fetchOpenTabs();
    const writesBeforeFailedRefresh = writes;
    await fns.loadSessionGroups(fns.getOpenTabIdsForSessionPruning());
    assert.equal(writes, writesBeforeFailedRefresh, 'an empty result from a failed refresh is never persisted');
    assert.deepEqual(persisted, seed, 'the manual assignment survives the failed sleep refresh');

    queryTabs = async () => [{
      id: 101,
      url: 'https://example.test/article',
      title: 'Article',
      windowId: 7,
      active: false,
      pinned: false,
      groupId: -1,
      index: 0,
      discarded: true,
    }];
    await fns.fetchOpenTabs();
    await fns.loadSessionGroups(fns.getOpenTabIdsForSessionPruning());
    assert.equal(fns.getSessionGroupsState().assignments['101'], 'reading');
    assert.equal(fns.getRealTabs()[0].discarded, true, 'a discarded normal URL remains a real tab');

    // The older read below starts first but returns a stale snapshot. Its
    // eventual write must not overwrite the later manual-group save.
    deferNextRead = true;
    readStarted = new Promise(resolve => { resolveReadStarted = resolve; });
    const staleLoad = fns.loadSessionGroups([101]);
    await readStarted;
    const newerState = {
      groups: [
        ...seed.groups,
        { id: 'later', name: 'Later', createdAt: '2026-08-17T00:00:01.000Z' },
      ],
      assignments: { 101: 'reading', 202: 'later' },
    };
    const newerSave = fns.saveSessionGroups(newerState);
    resolveDeferredRead();
    await Promise.all([staleLoad, newerSave]);
    assert.deepEqual(persisted, normalizeSessionGroups(newerState), 'the queued newer save wins over the older load');

    // A successful, authoritative snapshot is still allowed to remove an id
    // that really disappeared; the failure guard must not retain ghosts.
    queryTabs = async () => [];
    await fns.fetchOpenTabs();
    await fns.loadSessionGroups(fns.getOpenTabIdsForSessionPruning());
    assert.deepEqual(persisted, { groups: [], assignments: {} }, 'a real close is pruned after a trusted refresh');
  } finally {
    console.warn = originalWarn;
    for (const [name, previous] of previousGlobals) {
      if (previous.exists) globalThis[name] = previous.value;
      else delete globalThis[name];
    }
  }
});

test('a Chrome tab replacement transfers manual membership before the replacement is pruned', async () => {
  const fns = new Function(`
    let sessionGroupsMutationQueue = Promise.resolve();
    let sessionGroupsState = { groups: [], assignments: {} };
    const pendingSleepTabReplacementFallbacks = new Map();
    let sleepTabReplacementFallbackCleanupTimer = null;
    const SESSION_GROUPS_KEY = 'sessionGroups';
    ${extractFn(runtimeJs, 'enqueueSessionGroupsMutation')}
    ${extractFn(runtimeJs, 'pruneExpiredSleepTabReplacementFallbacks')}
    ${extractFn(runtimeJs, 'scheduleSleepTabReplacementFallbackCleanup')}
    ${extractFn(runtimeJs, 'rememberSleepTabReplacementFallback')}
    ${extractFn(runtimeJs, 'getSleepTabReplacementFallback')}
    ${extractFn(runtimeJs, 'clearSleepTabReplacementFallback')}
    ${extractFn(runtimeJs, 'migrateSessionGroupAssignmentForTabReplacement')}
    return {
      rememberSleepTabReplacementFallback,
      migrateSessionGroupAssignmentForTabReplacement,
      fallbacks: pendingSleepTabReplacementFallbacks,
      getState: () => sessionGroupsState,
      setState: value => { sessionGroupsState = value; },
    };
  `)();
  const originalGlobals = Object.fromEntries([
    'chrome',
    'normalizeSessionGroups',
    'runtimeTransferSessionGroupAssignment',
  ].map(name => [name, {
    exists: Object.prototype.hasOwnProperty.call(globalThis, name),
    value: globalThis[name],
  }]));
  const seed = {
    groups: [{ id: 'reading', name: 'Reading', createdAt: '2026-08-17T00:00:00.000Z' }],
    assignments: { 101: 'reading' },
  };
  let persisted = JSON.parse(JSON.stringify(seed));
  globalThis.normalizeSessionGroups = normalizeSessionGroups;
  globalThis.runtimeTransferSessionGroupAssignment = require('./session-groups.js').transferSessionGroupAssignment;
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => ({ sessionGroups: JSON.parse(JSON.stringify(persisted)) }),
        set: async value => { persisted = JSON.parse(JSON.stringify(value.sessionGroups)); },
      },
    },
  };

  try {
    assert.equal(await fns.migrateSessionGroupAssignmentForTabReplacement(202, 101), true);
    assert.deepEqual(persisted.assignments, { 202: 'reading' });
    assert.deepEqual(pruneSessionGroups(persisted, [202]), persisted, 'the next authoritative refresh keeps the replacement id');

    // This is the critical sleep race: a refresh has already removed the old
    // id, but Chrome then confirms that a new id replaced it.
    fns.setState(JSON.parse(JSON.stringify(seed)));
    fns.rememberSleepTabReplacementFallback(101);
    persisted = { groups: [], assignments: {} };
    assert.equal(await fns.migrateSessionGroupAssignmentForTabReplacement(303, 101), true);
    assert.deepEqual(persisted, {
      groups: seed.groups,
      assignments: { 303: 'reading' },
    });
  } finally {
    for (const [name, previous] of Object.entries(originalGlobals)) {
      if (previous.exists) globalThis[name] = previous.value;
      else delete globalThis[name];
    }
  }
});

test('sleep tab replacement fallbacks actively leave memory when their deadline expires', () => {
  const scheduled = [];
  const cleared = [];
  const fns = new Function('scheduleTimer', 'clearTimer', `
    const pendingSleepTabReplacementFallbacks = new Map();
    let sleepTabReplacementFallbackCleanupTimer = null;
    const setTimeout = scheduleTimer;
    const clearTimeout = clearTimer;
    ${extractFn(runtimeJs, 'pruneExpiredSleepTabReplacementFallbacks')}
    ${extractFn(runtimeJs, 'scheduleSleepTabReplacementFallbackCleanup')}
    return {
      fallbacks: pendingSleepTabReplacementFallbacks,
      scheduleSleepTabReplacementFallbackCleanup,
      getTimer: () => sleepTabReplacementFallbackCleanupTimer,
    };
  `)(
    (callback, delay) => {
      const timer = { callback, delay };
      scheduled.push(timer);
      return timer;
    },
    timer => cleared.push(timer)
  );

  fns.fallbacks.set('101', { expiresAt: Date.now() + 15000 });
  fns.scheduleSleepTabReplacementFallbackCleanup();
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delay > 0, true, 'the cleanup waits until the fallback deadline');

  fns.fallbacks.get('101').expiresAt = Date.now() - 1;
  scheduled[0].callback();

  assert.equal(fns.fallbacks.size, 0, 'the deadline callback deletes expired fallback state without another event');
  assert.equal(fns.getTimer(), null, 'no cleanup timer remains after the final fallback expires');
  assert.equal(cleared.length, 0, 'the completed timer is not cleared as if it were still pending');
});

test('runWithSuppressedRefresh releases the refresh gate after success and rejection', async () => {
  const fn = new Function(`${extractFn(runtimeJs, 'runWithSuppressedRefresh')}\nreturn runWithSuppressedRefresh;`)();
  const previousWindow = globalThis.window;
  globalThis.window = { __suppressAutoRefreshUntil: 0 };
  try {
    const value = await fn(async () => 'completed');
    assert.equal(value, 'completed');
    assert.equal(globalThis.window.__suppressAutoRefreshUntil, 0);

    await assert.rejects(fn(async () => { throw new Error('close failed'); }), /close failed/);
    assert.equal(globalThis.window.__suppressAutoRefreshUntil, 0, 'a rejected close/render task cannot strand auto-refresh suppression');
  } finally {
    globalThis.window = previousWindow;
  }
});

// ---------------------------------------------------------------------------
// Behavioral: restore-created tabs start ASLEEP (discard-on-restore)
// ---------------------------------------------------------------------------

test('openSavedTabsInCurrentWindow returns background discard requests after creating tabs', async () => {
  const fn = new Function(`
    ${extractFn(runtimeJs, 'openSavedTabsInCurrentWindow')}
    return openSavedTabsInCurrentWindow;
  `)();

  globalThis.getCurrentWindowId = async () => 501;
  globalThis.chrome = {
    windows: { getCurrent: async () => ({ id: 501 }) },
    tabs: {
      create: async (opts) => ({
        id: opts.url === 'https://a.test' ? 1001 : opts.url === 'https://b.test' ? 1002 : 1003,
        url: opts.url,
        active: !!opts.active,
        windowId: opts.windowId ?? 501,
      }),
    },
  };

  const result = await fn([
    { url: 'https://a.test' },
    { url: 'https://b.test' },
    { url: 'https://c.test' },
  ]);

  // All restored tabs are queued. The active first tab is kept live by the
  // discard helper until focus moves away; the two background tabs can sleep
  // as soon as session restore finishes grouping/name/order operations.
  assert.deepEqual(result.restoredTabs.map(t => t.id), [1001, 1002, 1003]);
  assert.deepEqual(result.restoredTabs.map(t => t.sourceIndex), [0, 1, 2], 'saved tab instances retain their source order');
  assert.deepEqual(result.backgroundTabDiscards, [
    { tabId: 1001, url: 'https://a.test' },
    { tabId: 1002, url: 'https://b.test' },
    { tabId: 1003, url: 'https://c.test' },
  ]);
  delete globalThis.getCurrentWindowId;
  delete globalThis.chrome;
});

test('openSavedTabsInNewWindow returns background discard requests after creating tabs', async () => {
  const fn = new Function(`
    ${extractFn(runtimeJs, 'openSavedTabsInNewWindow')}
    return openSavedTabsInNewWindow;
  `)();

  globalThis.chrome = {
    windows: {
      create: async (opts) => ({ id: 502, tabs: [{ id: 2001, url: opts.url, active: true }] }),
    },
    tabs: {
      create: async (opts) => ({
        id: opts.url === 'https://a.test' ? 2001 : opts.url === 'https://b.test' ? 2002 : 2003,
        url: opts.url,
        active: !!opts.active,
        windowId: opts.windowId ?? 502,
      }),
    },
  };

  const result = await fn([
    { url: 'https://a.test' },
    { url: 'https://b.test' },
    { url: 'https://c.test' },
  ]);

  // The first tab comes from windows.create (active), but remains queued so it
  // can sleep automatically after the user switches away.
  assert.deepEqual(result.restoredTabs.map(t => t.id), [2001, 2002, 2003]);
  assert.deepEqual(result.restoredTabs.map(t => t.sourceIndex), [0, 1, 2], 'saved tab instances retain their source order');
  assert.deepEqual(result.backgroundTabDiscards, [
    { tabId: 2001, url: 'https://a.test' },
    { tabId: 2002, url: 'https://b.test' },
    { tabId: 2003, url: 'https://c.test' },
  ]);
  delete globalThis.chrome;
});

test('restoreSavedTabSession schedules background discards and saves manual groups', async () => {
  const fn = new Function(`
    const calls = [];
    const runtimeGetSavedTabSessions = async () => ([{
      id: 'session-1',
      tabs: [
        { url: 'https://a.test' },
        { url: 'https://b.test' },
        { url: 'https://c.test' },
      ],
    }]);
    const runtimeGetSavedSessionRestoreMode = () => 'new-window';
    const runtimeCreateRestoredSessionGroups = () => {
      calls.push('plan');
      return {
        state: { groups: [], assignments: {} },
      };
    };
    let sessionGroupsState = { groups: [], assignments: {} };
    async function saveSessionGroups() { calls.push('save'); }
    async function renderDashboard() { calls.push('render'); }
    async function closeDashboardAfterTabFocus(tabId) { calls.push('close-dashboard:' + tabId); }
    async function runWithSuppressedRefresh(task) { return task(); }
    function discardRestoredTabAfterCommit(tabId) { calls.push('discard:' + tabId); }
    ${extractFn(runtimeJs, 'openSavedTabsInNewWindow')}
    ${extractFn(runtimeJs, 'scheduleRestoredSessionBackgroundDiscards')}
    ${extractFn(runtimeJs, 'restoreSavedTabSession')}
    return { restoreSavedTabSession, calls };
  `)();

  globalThis.chrome = {
    windows: {
      create: async opts => ({ id: 701, tabs: [{ id: 3001, url: opts.url, active: true, windowId: 701 }] }),
    },
    tabs: {
      create: async opts => ({
        id: opts.url === 'https://b.test' ? 3002 : 3003,
        url: opts.url,
        active: !!opts.active,
        windowId: opts.windowId,
      }),
    },
  };

  try {
    const result = await fn.restoreSavedTabSession('session-1');

    assert.equal(result.restoredCount, 3);
    assert.deepEqual(fn.calls, [
      'plan',
      'discard:3001',
      'discard:3002',
      'discard:3003',
      'save',
      'render',
      'close-dashboard:3001',
    ]);
  } finally {
    delete globalThis.chrome;
  }
});

test('discardRestoredTabAfterCommit uses one state check then waits for a Chrome tab update', async () => {
  const eventListeners = [];
  const fn = new Function(`
    ${extractFn(runtimeJs, 'discardTab')}
    const RESTORED_TAB_DISCARD_TIMEOUT_MS = 15000;
    const RESTORED_TAB_DISCARD_RETRY_MS = 1000;
    const restoredTabDiscardQueue = new Map();
    let restoredTabDiscardDeadlineTimer = null;
    let restoredTabDiscardListenersAttached = false;
    ${extractFn(runtimeJs, 'getRestoredTabNavigationIdentity')}
    ${extractFn(runtimeJs, 'isWebNavigationUrl')}
    ${extractFn(runtimeJs, 'isRestoredTabNavigationReady')}
    ${extractFn(runtimeJs, 'removeRestoredTabDiscard')}
    ${extractFn(runtimeJs, 'scheduleRestoredTabDiscardDeadline')}
    ${extractFn(runtimeJs, 'tryDiscardRestoredTabAfterCommit')}
    ${extractFn(runtimeJs, 'ensureRestoredTabDiscardListeners')}
    ${extractFn(runtimeJs, 'discardRestoredTabAfterCommit')}
    return { discardRestoredTabAfterCommit, queue: restoredTabDiscardQueue };
  `)();

  const discarded = [];
  let getCalls = 0;
  globalThis.chrome = {
    tabs: {
      get: async () => {
        getCalls += 1;
        return { id: 71, url: 'about:blank', status: 'loading' };
      },
      discard: async id => { discarded.push(Number(id)); },
      onUpdated: { addListener: listener => eventListeners.push(listener) },
      onRemoved: { addListener: () => {} },
    },
  };

  try {
    fn.discardRestoredTabAfterCommit(71, 'https://saved.example/article');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(getCalls, 1, 'only the initial race-closing state check reads the tab');
    assert.equal(discarded.length, 0);
    assert.equal(eventListeners.length, 1, 'one shared tabs.onUpdated listener is installed');

    eventListeners[0](71, { url: 'https://redirect.example', status: 'loading' }, {
      id: 71,
      url: 'https://redirect.example',
      status: 'loading',
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(discarded, [], 'a still-loading redirect is not discarded prematurely');

    eventListeners[0](71, { status: 'complete' }, {
      id: 71,
      url: 'https://redirect.example',
      status: 'complete',
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(discarded, [71], 'the completed redirect is safely discarded');
    assert.equal(fn.queue.size, 0, 'completed work leaves the shared queue');
  } finally {
    delete globalThis.chrome;
  }
});

test('restore discard requests survive a transient Chrome discard failure', async () => {
  const eventListeners = [];
  const fn = new Function(`
    ${extractFn(runtimeJs, 'discardTab')}
    const RESTORED_TAB_DISCARD_TIMEOUT_MS = 15000;
    const RESTORED_TAB_DISCARD_RETRY_MS = 1000;
    const restoredTabDiscardQueue = new Map();
    let restoredTabDiscardDeadlineTimer = null;
    let restoredTabDiscardListenersAttached = false;
    ${extractFn(runtimeJs, 'getRestoredTabNavigationIdentity')}
    ${extractFn(runtimeJs, 'isWebNavigationUrl')}
    ${extractFn(runtimeJs, 'isRestoredTabNavigationReady')}
    ${extractFn(runtimeJs, 'removeRestoredTabDiscard')}
    ${extractFn(runtimeJs, 'scheduleRestoredTabDiscardDeadline')}
    ${extractFn(runtimeJs, 'tryDiscardRestoredTabAfterCommit')}
    ${extractFn(runtimeJs, 'ensureRestoredTabDiscardListeners')}
    ${extractFn(runtimeJs, 'discardRestoredTabAfterCommit')}
    return { discardRestoredTabAfterCommit, queue: restoredTabDiscardQueue };
  `)();

  let attempts = 0;
  globalThis.chrome = {
    tabs: {
      get: async () => ({ id: 72, url: 'https://saved.example/article', status: 'loading', active: false }),
      discard: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('temporarily busy');
      },
      onUpdated: { addListener: listener => eventListeners.push(listener) },
      onRemoved: { addListener: () => {} },
    },
  };

  try {
    fn.discardRestoredTabAfterCommit(72, 'https://saved.example/article');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 1);
    assert.equal(fn.queue.size, 1, 'a failed discard must remain eligible for retry');

    eventListeners[0](72, { status: 'complete' }, {
      id: 72,
      url: 'https://saved.example/article',
      status: 'complete',
      active: false,
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 2);
    assert.equal(fn.queue.size, 0, 'successful retry removes the pending request');
  } finally {
    delete globalThis.chrome;
  }
});

test('a finished error page is never treated as a committed navigation', async () => {
  const eventListeners = [];
  const fn = new Function(`
    ${extractFn(runtimeJs, 'discardTab')}
    const RESTORED_TAB_DISCARD_TIMEOUT_MS = 15000;
    const RESTORED_TAB_DISCARD_RETRY_MS = 1000;
    const restoredTabDiscardQueue = new Map();
    let restoredTabDiscardDeadlineTimer = null;
    let restoredTabDiscardListenersAttached = false;
    ${extractFn(runtimeJs, 'getRestoredTabNavigationIdentity')}
    ${extractFn(runtimeJs, 'isWebNavigationUrl')}
    ${extractFn(runtimeJs, 'isRestoredTabNavigationReady')}
    ${extractFn(runtimeJs, 'removeRestoredTabDiscard')}
    ${extractFn(runtimeJs, 'scheduleRestoredTabDiscardDeadline')}
    ${extractFn(runtimeJs, 'tryDiscardRestoredTabAfterCommit')}
    ${extractFn(runtimeJs, 'ensureRestoredTabDiscardListeners')}
    ${extractFn(runtimeJs, 'discardRestoredTabAfterCommit')}
    return { discardRestoredTabAfterCommit, queue: restoredTabDiscardQueue };
  `)();

  const discarded = [];
  globalThis.chrome = {
    tabs: {
      get: async () => ({ id: 73, url: 'about:blank', status: 'loading', active: false }),
      discard: async id => { discarded.push(Number(id)); },
      onUpdated: { addListener: listener => eventListeners.push(listener) },
      onRemoved: { addListener: () => {} },
    },
  };

  try {
    fn.discardRestoredTabAfterCommit(73, 'https://saved.example/article');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(discarded.length, 0);

    // A failed load lands on the network error page with status 'complete'.
    // That must not count as a committed destination: the tab holds no
    // restored content and discarding it can never protect the saved URL.
    eventListeners[0](73, { status: 'complete' }, {
      id: 73,
      url: 'chrome-error://chromewebdata/',
      status: 'complete',
      active: false,
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(discarded, [], 'a finished chrome-error page is not discarded');
    assert.equal(fn.queue.size, 1, 'the request stays queued for the real navigation');

    // Blocked frames land on about:blank#blocked, also with status complete.
    eventListeners[0](73, { status: 'complete' }, {
      id: 73,
      url: 'about:blank#blocked',
      status: 'complete',
      active: false,
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(discarded, [], 'a finished about:blank#blocked page is not discarded');

    // Once the real page finally commits, the queued request still fires.
    eventListeners[0](73, { url: 'https://saved.example/article', status: 'complete' }, {
      id: 73,
      url: 'https://saved.example/article',
      status: 'complete',
      active: false,
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(discarded, [73], 'the queued request discards once the real page commits');
    assert.equal(fn.queue.size, 0);
  } finally {
    delete globalThis.chrome;
  }
});

// @lat: [[tab-navigation#Close the dashboard after switching]]
test('focusTab closes only its dashboard after a successful switch', async () => {
  for (const mode of ['id', 'url', 'missing', 'failed', 'navigated', 'self', 'close-failed', 'uncached']) {
    const calls = [];
    const target = { id: mode === 'self' ? 90 : 42, windowId: 7, url: 'https://example.com/' };
    const chrome = {
      tabs: {
        get: async id => {
          if (id === 90) return { id, url: mode === 'navigated' ? 'https://other.example/' : 'chrome://newtab/' };
          return target;
        },
        update: async id => {
          calls.push(['activate', id]);
          if (mode === 'failed') throw new Error('activation failed');
        },
        remove: async id => {
          calls.push(['remove', id]);
          if (mode === 'close-failed') throw new Error('already closed');
        },
      },
      windows: { update: async id => calls.push(['focus-window', id]) },
    };
    const focus = new Function('chrome', 'currentDashboardTabId', `
      const getTabIdValue = value => value == null ? null : Number(value);
      const queryTabsForDashboardWindow = async () => ${mode === 'missing' ? '[]' : '[{ id: 42, windowId: 7, url: "https://example.com/" }]'};
      const runtimeGetCanonicalTabUrl = null;
      const getTabCanonicalUrl = tab => tab.url;
      const syncChromeTabGroupExpansionForTab = async () => {};
      const isTabHarborNewTabUrl = url => url === 'chrome://newtab/';
      ${extractFn(runtimeJs, 'closeDashboardAfterTabFocus')}
      ${extractFn(runtimeJs, 'focusTab')}
      return focusTab;
    `)(chrome, mode === 'uncached' ? null : 90);
    const result = focus('https://example.com/', ['url', 'missing'].includes(mode) ? null : target.id);
    if (mode === 'failed') {
      await assert.rejects(result, /activation failed/);
    } else {
      assert.equal(await result, mode !== 'missing');
    }
    const shouldClose = ['id', 'url', 'close-failed'].includes(mode);
    assert.deepEqual(calls.filter(call => call[0] === 'remove'), shouldClose ? [['remove', 90]] : [], mode);
    if (shouldClose) assert.deepEqual(calls.slice(0, 2), [['activate', 42], ['focus-window', 7]]);
  }
});

// @lat: [[tab-navigation#Close the dashboard after restoring a saved session]]
test('saved session restore closes its originating dashboard only after success in either restore mode', async () => {
  for (const restoreMode of ['current-window', 'new-window']) {
    for (const scenario of ['success', 'failed', 'save-failed', 'empty', 'navigated', 'close-failed']) {
      const calls = [];
      const chrome = {
        tabs: {
          get: async id => ({ id, url: scenario === 'navigated' ? 'https://other.example/' : 'chrome://newtab/' }),
          remove: async id => {
            calls.push(['remove', id]);
            if (scenario === 'close-failed') throw new Error('already closed');
          },
        },
      };
      const restore = new Function('chrome', 'restoreMode', 'scenario', 'calls', `
        const currentDashboardTabId = 90;
        const isTabHarborNewTabUrl = url => url === 'chrome://newtab/';
        const runtimeGetSavedTabSessions = async () => [{ id: 'saved', tabs: [{ url: 'https://example.com/' }] }];
        const runtimeGetSavedSessionRestoreMode = () => restoreMode;
        const runtimeCreateRestoredSessionGroups = () => ({ state: {}, chromeGroupPlans: [] });
        const sessionGroupsState = {};
        const runWithSuppressedRefresh = task => task();
        const open = async mode => {
          calls.push(['open', mode]);
          if (scenario === 'failed') throw new Error('restore failed');
          return { restoredTabs: scenario === 'empty' ? [] : [{ id: 42 }], windowId: 7, backgroundTabDiscards: [] };
        };
        const openSavedTabsInCurrentWindow = () => open('current-window');
        const openSavedTabsInNewWindow = () => open('new-window');
        const restoreChromeGroupsForSession = async () => { calls.push(['groups']); return {}; };
        const scheduleRestoredSessionBackgroundDiscards = () => {};
        const saveSessionGroups = async () => {
          calls.push(['save']);
          if (scenario === 'save-failed') throw new Error('save failed');
        };
        const renderDashboard = async () => { calls.push(['render']); };
        ${extractFn(runtimeJs, 'closeDashboardAfterTabFocus')}
        ${extractFn(runtimeJs, 'restoreSavedTabSession')}
        return restoreSavedTabSession;
      `)(chrome, restoreMode, scenario, calls);

      if (['failed', 'save-failed'].includes(scenario)) {
        await assert.rejects(restore('saved'), /failed/);
      } else {
        const result = await restore('saved');
        assert.equal(result.restoredCount, scenario === 'empty' ? 0 : 1);
      }
      assert.deepEqual(calls[0], ['open', restoreMode]);
      const shouldClose = ['success', 'close-failed'].includes(scenario);
      assert.deepEqual(calls.filter(call => call[0] === 'remove'), shouldClose ? [['remove', 90]] : [], `${restoreMode}: ${scenario}`);
      if (shouldClose) {
        assert.deepEqual(calls.slice(-3), [['save'], ['render'], ['remove', 90]]);
      }
    }
  }
});
