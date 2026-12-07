'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const paneSplit = require('./pane-split.js');

test('normalizePaneSplitState defaults to 58.7% expanded split and clamps out-of-range ratios', () => {
  const initial = paneSplit.normalizePaneSplitState();
  assert.equal(initial.leftCollapsed, false);
  assert.equal(initial.leftRatio, paneSplit.DEFAULT_LEFT_RATIO);
  assert.equal(initial.lastExpandedRatio, paneSplit.DEFAULT_LEFT_RATIO);

  const clampedHigh = paneSplit.normalizePaneSplitState({ leftRatio: 0.98 });
  assert.equal(clampedHigh.leftRatio, paneSplit.MAX_LEFT_RATIO);
  assert.equal(clampedHigh.leftCollapsed, false);

  const clampedLow = paneSplit.normalizePaneSplitState({ leftRatio: 0.05 });
  assert.equal(clampedLow.leftRatio, paneSplit.MIN_LEFT_RATIO);

  const collapsed = paneSplit.normalizePaneSplitState({
    leftCollapsed: true,
    leftRatio: 0.4,
    lastExpandedRatio: 0.48,
  });
  assert.equal(collapsed.leftCollapsed, true);
  assert.equal(collapsed.leftRatio, 0);
  assert.equal(collapsed.lastExpandedRatio, 0.48);
});

test('computePaneSplitFromPointer resizes smoothly within bounds and collapses when dragged far left', () => {
  const containerLeft = 100;
  const containerWidth = 1200;

  // Drag near middle -> ~50% ratio
  const mid = paneSplit.computePaneSplitFromPointer({
    pointerX: containerLeft + 600,
    containerLeft,
    containerWidth,
    wasCollapsed: false,
    lastExpandedRatio: 0.587,
  });
  assert.equal(mid.state.leftCollapsed, false);
  assert.equal(mid.nearCollapse, false);
  assert.ok(mid.state.leftRatio >= 0.48 && mid.state.leftRatio <= 0.52);

  // Drag into warning zone (between COLLAPSE_THRESHOLD_PX and MIN_LEFT_PX) -> clamps to min width & signals nearCollapse
  const warning = paneSplit.computePaneSplitFromPointer({
    pointerX: containerLeft + 200,
    containerLeft,
    containerWidth,
    wasCollapsed: false,
    lastExpandedRatio: 0.587,
  });
  assert.equal(warning.state.leftCollapsed, false);
  assert.equal(warning.nearCollapse, true);
  assert.equal(warning.state.leftRatio, paneSplit.MIN_LEFT_RATIO);

  // Drag past far-left threshold -> completely collapses left column while remembering prior ratio
  const collapsed = paneSplit.computePaneSplitFromPointer({
    pointerX: containerLeft + 80,
    containerLeft,
    containerWidth,
    wasCollapsed: false,
    lastExpandedRatio: 0.52,
  });
  assert.equal(collapsed.state.leftCollapsed, true);
  assert.equal(collapsed.state.leftRatio, 0);
  assert.equal(collapsed.state.lastExpandedRatio, 0.52);

  // Dragging right out of collapsed uses hysteresis before expanding
  const stillCollapsed = paneSplit.computePaneSplitFromPointer({
    pointerX: containerLeft + 150,
    containerLeft,
    containerWidth,
    wasCollapsed: true,
    lastExpandedRatio: 0.52,
  });
  assert.equal(stillCollapsed.state.leftCollapsed, true);

  const reExpanded = paneSplit.computePaneSplitFromPointer({
    pointerX: containerLeft + 460,
    containerLeft,
    containerWidth,
    wasCollapsed: true,
    lastExpandedRatio: 0.52,
  });
  assert.equal(reExpanded.state.leftCollapsed, false);
  assert.ok(reExpanded.state.leftRatio > paneSplit.MIN_LEFT_RATIO);
});

test('stepPaneSplitByKeyboard supports arrows, Home collapse, End reset, and Enter/Space toggle', () => {
  const start = paneSplit.normalizePaneSplitState({ leftRatio: 0.5 });

  const wider = paneSplit.stepPaneSplitByKeyboard(start, 'ArrowRight');
  assert.equal(wider.leftRatio, 0.53);

  const narrowerLarge = paneSplit.stepPaneSplitByKeyboard(start, 'ArrowLeft', { shiftKey: true });
  assert.equal(narrowerLarge.leftRatio, 0.42);

  const atMin = paneSplit.normalizePaneSplitState({ leftRatio: paneSplit.MIN_LEFT_RATIO });
  const collapsedByArrow = paneSplit.stepPaneSplitByKeyboard(atMin, 'ArrowLeft');
  assert.equal(collapsedByArrow.leftCollapsed, true);
  assert.equal(collapsedByArrow.leftRatio, 0);

  const restoredByArrow = paneSplit.stepPaneSplitByKeyboard(collapsedByArrow, 'ArrowRight');
  assert.equal(restoredByArrow.leftCollapsed, false);
  assert.equal(restoredByArrow.leftRatio, paneSplit.MIN_LEFT_RATIO);

  const collapsedByHome = paneSplit.stepPaneSplitByKeyboard(start, 'Home');
  assert.equal(collapsedByHome.leftCollapsed, true);
  assert.equal(collapsedByHome.lastExpandedRatio, 0.5);

  const toggledOpen = paneSplit.stepPaneSplitByKeyboard(collapsedByHome, 'Enter');
  assert.equal(toggledOpen.leftCollapsed, false);
  assert.equal(toggledOpen.leftRatio, 0.5);

  const reset = paneSplit.stepPaneSplitByKeyboard(wider, 'End');
  assert.equal(reset.leftCollapsed, false);
  assert.equal(reset.leftRatio, paneSplit.DEFAULT_LEFT_RATIO);
});

test('index.html, style.css, and dashboard-runtime.js wire full left-column split, Settings toggle, and auto-hiding pane scrollbars', () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  const runtimeJs = fs.readFileSync(path.join(__dirname, 'dashboard-runtime.js'), 'utf8');

  assert.match(html, /id="dashboardSplitter"[\s\S]*role="separator"/);
  assert.doesNotMatch(html, /id="dashboardSplitterRestore"/);
  assert.match(html, /<script src="pane-split\.js"><\/script>\s*<script src="dashboard-runtime\.js"><\/script>/);

  // Full left-side content (top nav domain icons, duplicate banner, open tabs, footer stats) hides with left column
  assert.match(css, /\.container:has\(> #homePage\.is-active\) #workspaceTopNav \.group-nav-list\[data-nav-kind="open-tabs"\]/);
  assert.match(css, /\.container\.is-left-pane-collapsed:has\(> #homePage\.is-active\) #workspaceTopNav \.group-nav-list\[data-nav-kind="open-tabs"\]/);
  assert.match(css, /\.container\.is-left-pane-collapsed:has\(> #homePage\.is-active\) #homePage > footer \.footer-stats/);
  assert.match(css, /#dashboardColumns\.is-left-collapsed > \.dashboard-splitter:not\(\.is-dragging\)\s*\{\s*display:\s*none !important;/);
  assert.match(css, /#dashboardColumns\.is-left-collapsed > \.active-section\s*\{\s*display:\s*none !important;/);

  // Independent scroll with scrollbars hidden at rest and revealed only while .is-scrolling
  assert.match(css, /#dashboardColumns > \.active-section\s*\{[\s\S]*overflow-y:\s*auto;[\s\S]*overscroll-behavior:\s*contain;[\s\S]*scrollbar-color:\s*transparent transparent;/);
  assert.match(css, /#dashboardColumns > \.page-header\s*\{[\s\S]*overflow-y:\s*auto;[\s\S]*overscroll-behavior:\s*contain;[\s\S]*scrollbar-color:\s*transparent transparent;/);
  assert.match(css, /#dashboardColumns > \.active-section\.is-scrolling,\s*#dashboardColumns > \.page-header\.is-scrolling/);

  // Settings toggle wired in Features panel and click handler
  assert.match(runtimeJs, /data-action="toggle-left-pane"/);
  assert.match(runtimeJs, /if \(action === 'toggle-left-pane'\)/);
  assert.match(runtimeJs, /TabHarborPaneSplit\?\.mountPaneSplit\?\.\(\)/);
  assert.match(runtimeJs, /getWorkspacePaneScrollElements\(\)/);
  assert.match(runtimeJs, /getOpenTabsScrollContainer\(\)/);
});
