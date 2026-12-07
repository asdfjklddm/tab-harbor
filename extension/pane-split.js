'use strict';

(function attachTabHarborPaneSplit(globalScope) {
  const PANE_SPLIT_STORAGE_KEY = 'paneSplitLayout';
  const PANE_SPLIT_LOCAL_CACHE_KEY = 'tabHarborPaneSplit';
  const DEFAULT_LEFT_RATIO = 0.587;
  const MIN_LEFT_RATIO = 0.22;
  const MAX_LEFT_RATIO = 0.72;
  const MIN_LEFT_PX = 240;
  const MIN_RIGHT_PX = 320;
  const COLLAPSE_THRESHOLD_PX = 140;
  const EXPAND_THRESHOLD_PX = 156;
  const DEFAULT_SPLITTER_WIDTH = 28;
  const KEYBOARD_STEP = 0.03;
  const KEYBOARD_LARGE_STEP = 0.08;
  const SCROLLBAR_IDLE_HIDE_MS = 800;

  function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function roundRatio(ratio) {
    return Math.round(ratio * 1000) / 1000;
  }

  function normalizePaneSplitState(input) {
    const raw = input && typeof input === 'object' ? input : {};
    const rawLast = Number(raw.lastExpandedRatio);
    const lastExpandedRatio = Number.isFinite(rawLast)
      ? roundRatio(clampNumber(rawLast, MIN_LEFT_RATIO, MAX_LEFT_RATIO))
      : DEFAULT_LEFT_RATIO;
    const leftCollapsed = raw.leftCollapsed === true;
    const rawRatio = Number(raw.leftRatio);
    const expandedRatio = Number.isFinite(rawRatio) && rawRatio > 0
      ? roundRatio(clampNumber(rawRatio, MIN_LEFT_RATIO, MAX_LEFT_RATIO))
      : lastExpandedRatio;

    return {
      leftRatio: leftCollapsed ? 0 : expandedRatio,
      leftCollapsed,
      lastExpandedRatio: leftCollapsed ? lastExpandedRatio : expandedRatio,
    };
  }

  function computePaneSplitFromPointer({
    pointerX,
    containerLeft,
    containerWidth,
    splitterWidth = DEFAULT_SPLITTER_WIDTH,
    wasCollapsed = false,
    lastExpandedRatio = DEFAULT_LEFT_RATIO,
  }) {
    const safeWidth = Math.max(1, Number(containerWidth) || 0);
    const safeSplitter = Math.max(0, Number(splitterWidth) || 0);
    const availableWidth = Math.max(1, safeWidth - safeSplitter);
    const rawLeftPx = (Number(pointerX) || 0) - (Number(containerLeft) || 0) - safeSplitter / 2;
    const safeLastExpanded = roundRatio(
      clampNumber(
        Number.isFinite(Number(lastExpandedRatio)) ? Number(lastExpandedRatio) : DEFAULT_LEFT_RATIO,
        MIN_LEFT_RATIO,
        MAX_LEFT_RATIO,
      ),
    );

    const collapseCutoff = wasCollapsed ? EXPAND_THRESHOLD_PX : COLLAPSE_THRESHOLD_PX;
    if (rawLeftPx <= collapseCutoff) {
      return {
        state: {
          leftRatio: 0,
          leftCollapsed: true,
          lastExpandedRatio: safeLastExpanded,
        },
        nearCollapse: false,
      };
    }

    const minLeftPx = Math.max(MIN_LEFT_PX, availableWidth * MIN_LEFT_RATIO);
    const maxLeftPx = Math.min(
      availableWidth - MIN_RIGHT_PX,
      availableWidth * MAX_LEFT_RATIO,
    );
    const effectiveMaxPx = Math.max(minLeftPx, maxLeftPx);
    const clampedLeftPx = clampNumber(rawLeftPx, minLeftPx, effectiveMaxPx);
    const ratio = roundRatio(clampNumber(clampedLeftPx / availableWidth, MIN_LEFT_RATIO, MAX_LEFT_RATIO));
    const nearCollapse = rawLeftPx < minLeftPx;

    return {
      state: {
        leftRatio: ratio,
        leftCollapsed: false,
        lastExpandedRatio: ratio,
      },
      nearCollapse,
    };
  }

  function stepPaneSplitByKeyboard(currentState, key, { shiftKey = false } = {}) {
    const state = normalizePaneSplitState(currentState);
    const step = shiftKey ? KEYBOARD_LARGE_STEP : KEYBOARD_STEP;

    if (key === 'Home') {
      return {
        leftRatio: 0,
        leftCollapsed: true,
        lastExpandedRatio: state.lastExpandedRatio,
      };
    }

    if (key === 'End') {
      return {
        leftRatio: DEFAULT_LEFT_RATIO,
        leftCollapsed: false,
        lastExpandedRatio: DEFAULT_LEFT_RATIO,
      };
    }

    if (key === 'Enter' || key === ' ') {
      if (state.leftCollapsed) {
        return {
          leftRatio: state.lastExpandedRatio,
          leftCollapsed: false,
          lastExpandedRatio: state.lastExpandedRatio,
        };
      }
      return {
        leftRatio: 0,
        leftCollapsed: true,
        lastExpandedRatio: state.lastExpandedRatio,
      };
    }

    if (key === 'ArrowLeft') {
      if (state.leftCollapsed) return state;
      const next = state.leftRatio - step;
      if (next < MIN_LEFT_RATIO - 0.005) {
        return {
          leftRatio: 0,
          leftCollapsed: true,
          lastExpandedRatio: state.lastExpandedRatio,
        };
      }
      const clamped = roundRatio(clampNumber(next, MIN_LEFT_RATIO, MAX_LEFT_RATIO));
      return {
        leftRatio: clamped,
        leftCollapsed: false,
        lastExpandedRatio: clamped,
      };
    }

    if (key === 'ArrowRight') {
      if (state.leftCollapsed) {
        const expanded = roundRatio(clampNumber(state.lastExpandedRatio, MIN_LEFT_RATIO, MAX_LEFT_RATIO));
        return {
          leftRatio: expanded,
          leftCollapsed: false,
          lastExpandedRatio: expanded,
        };
      }
      const clamped = roundRatio(clampNumber(state.leftRatio + step, MIN_LEFT_RATIO, MAX_LEFT_RATIO));
      return {
        leftRatio: clamped,
        leftCollapsed: false,
        lastExpandedRatio: clamped,
      };
    }

    return null;
  }

  function readCachedPaneSplit() {
    try {
      const raw = globalScope.localStorage?.getItem(PANE_SPLIT_LOCAL_CACHE_KEY);
      if (!raw) return null;
      return normalizePaneSplitState(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function writeCachedPaneSplit(state) {
    try {
      globalScope.localStorage?.setItem(PANE_SPLIT_LOCAL_CACHE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  let currentPaneSplitState = readCachedPaneSplit() || normalizePaneSplitState();
  let paneSplitMounted = false;
  let storageListenerAttached = false;
  let activeDragSession = null;

  function translateLabel(key, fallback) {
    const tFn = globalScope.TabHarborI18n?.t;
    if (typeof tFn === 'function') {
      const result = tFn(key);
      if (result && result !== key) return result;
    }
    return fallback;
  }

  function getPaneElements() {
    const doc = globalScope.document;
    if (!doc) return {};
    return {
      containerEl: doc.querySelector('.container'),
      columnsEl: doc.getElementById('dashboardColumns'),
      openTabsEl: doc.getElementById('openTabsSection'),
      rightRailEl: doc.querySelector('#dashboardColumns > .page-header'),
      splitterEl: doc.getElementById('dashboardSplitter'),
      toggleSwitchEl: doc.querySelector('[data-action="toggle-left-pane"]'),
    };
  }

  function syncSettingsToggle(collapsed, toggleSwitchEl = globalScope.document?.querySelector?.('[data-action="toggle-left-pane"]')) {
    if (!toggleSwitchEl) return;
    const visible = !collapsed;
    toggleSwitchEl.classList.toggle('is-active', visible);
    toggleSwitchEl.setAttribute('aria-pressed', String(visible));
  }

  function applyPaneSplitToDom(state = currentPaneSplitState, elements = getPaneElements()) {
    const normalized = normalizePaneSplitState(state);
    const { containerEl, columnsEl, openTabsEl, splitterEl, toggleSwitchEl } = elements || {};
    const effectiveRatio = normalized.leftCollapsed ? 0 : normalized.leftRatio;

    if (containerEl) {
      containerEl.style.setProperty('--pane-left-ratio', String(effectiveRatio));
      containerEl.classList.toggle('is-left-pane-collapsed', normalized.leftCollapsed);
    }

    if (columnsEl) {
      columnsEl.style.setProperty('--pane-left-ratio', String(effectiveRatio));
      columnsEl.classList.toggle('is-left-collapsed', normalized.leftCollapsed);
    }

    if (openTabsEl) {
      if (normalized.leftCollapsed) {
        openTabsEl.setAttribute('aria-hidden', 'true');
      } else {
        openTabsEl.removeAttribute('aria-hidden');
      }
    }

    if (splitterEl) {
      const percent = Math.round(effectiveRatio * 100);
      splitterEl.setAttribute('aria-valuenow', String(percent));
      splitterEl.setAttribute('aria-valuemin', '0');
      splitterEl.setAttribute('aria-valuemax', String(Math.round(MAX_LEFT_RATIO * 100)));
      const resizeLabel = translateLabel('resizeWorkspaceColumns', 'Resize left and right columns');
      splitterEl.setAttribute('aria-label', resizeLabel);
      splitterEl.title = resizeLabel;
      splitterEl.classList.toggle('is-collapsed', normalized.leftCollapsed);
    }

    syncSettingsToggle(normalized.leftCollapsed, toggleSwitchEl);

    return normalized;
  }

  async function persistPaneSplitState(nextState) {
    currentPaneSplitState = normalizePaneSplitState(nextState);
    writeCachedPaneSplit(currentPaneSplitState);
    applyPaneSplitToDom(currentPaneSplitState);

    if (globalScope.chrome?.storage?.local?.set) {
      try {
        await globalScope.chrome.storage.local.set({
          [PANE_SPLIT_STORAGE_KEY]: currentPaneSplitState,
        });
      } catch {
        // Keep local state even if chrome.storage rejects
      }
    }
    return currentPaneSplitState;
  }

  async function loadPaneSplitLayout() {
    let loaded = readCachedPaneSplit();
    if (globalScope.chrome?.storage?.local?.get) {
      try {
        const stored = await globalScope.chrome.storage.local.get(PANE_SPLIT_STORAGE_KEY);
        if (stored && stored[PANE_SPLIT_STORAGE_KEY]) {
          loaded = normalizePaneSplitState(stored[PANE_SPLIT_STORAGE_KEY]);
        }
      } catch {
        // Fall back to cached or default layout
      }
    }
    currentPaneSplitState = loaded || normalizePaneSplitState();
    writeCachedPaneSplit(currentPaneSplitState);
    applyPaneSplitToDom(currentPaneSplitState);
    return currentPaneSplitState;
  }

  function isNarrowViewport() {
    if (typeof globalScope.matchMedia === 'function') {
      return globalScope.matchMedia('(max-width: 960px)').matches;
    }
    return (Number(globalScope.innerWidth) || 1280) <= 960;
  }

  function finishActiveDrag(commit = true) {
    if (!activeDragSession) return;
    const session = activeDragSession;
    activeDragSession = null;

    const { splitterEl } = getPaneElements();
    if (splitterEl) {
      splitterEl.classList.remove('is-dragging', 'is-near-collapse');
      try {
        if (splitterEl.hasPointerCapture?.(session.pointerId)) {
          splitterEl.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }
    }
    globalScope.document?.body?.classList.remove('is-pane-resizing');

    if (commit) {
      void persistPaneSplitState(currentPaneSplitState);
    } else if (session.initialState) {
      currentPaneSplitState = session.initialState;
      applyPaneSplitToDom(currentPaneSplitState);
    }
  }

  function handleSplitterPointerDown(event) {
    if (event.button !== 0 || isNarrowViewport()) return;
    const { columnsEl, splitterEl } = getPaneElements();
    if (!columnsEl || !splitterEl) return;

    event.preventDefault();
    const rect = columnsEl.getBoundingClientRect();

    activeDragSession = {
      pointerId: event.pointerId,
      containerLeft: rect.left,
      containerWidth: rect.width,
      splitterWidth: DEFAULT_SPLITTER_WIDTH,
      initialState: normalizePaneSplitState(currentPaneSplitState),
    };

    try {
      splitterEl.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore pointer capture errors
    }

    splitterEl.classList.add('is-dragging');
    globalScope.document?.body?.classList.add('is-pane-resizing');
  }

  function handleSplitterPointerMove(event) {
    if (!activeDragSession || event.pointerId !== activeDragSession.pointerId) return;
    const { splitterEl } = getPaneElements();

    event.preventDefault();

    const { state, nearCollapse } = computePaneSplitFromPointer({
      pointerX: event.clientX,
      containerLeft: activeDragSession.containerLeft,
      containerWidth: activeDragSession.containerWidth,
      splitterWidth: activeDragSession.splitterWidth,
      wasCollapsed: currentPaneSplitState.leftCollapsed,
      lastExpandedRatio: currentPaneSplitState.lastExpandedRatio,
    });

    currentPaneSplitState = state;
    applyPaneSplitToDom(currentPaneSplitState);
    if (splitterEl) {
      splitterEl.classList.toggle('is-near-collapse', nearCollapse);
    }
  }

  function handleSplitterPointerUp(event) {
    if (!activeDragSession || event.pointerId !== activeDragSession.pointerId) return;
    finishActiveDrag(true);
  }

  function handleSplitterPointerCancel(event) {
    if (!activeDragSession || event.pointerId !== activeDragSession.pointerId) return;
    finishActiveDrag(false);
  }

  function handleSplitterKeyDown(event) {
    if (isNarrowViewport()) return;
    const nextState = stepPaneSplitByKeyboard(currentPaneSplitState, event.key, {
      shiftKey: event.shiftKey,
    });
    if (!nextState) return;
    event.preventDefault();
    void persistPaneSplitState(nextState);
  }

  function handleSplitterDoubleClick(event) {
    if (isNarrowViewport()) return;
    event.preventDefault();
    if (currentPaneSplitState.leftCollapsed) {
      void expandLeftPane();
    } else {
      void resetPaneSplit();
    }
  }

  function attachAutoHideScrollbar(el) {
    if (!el || el.dataset?.autoHideScrollAttached) return;
    if (el.dataset) el.dataset.autoHideScrollAttached = '1';
    let hideTimer = null;
    el.addEventListener('scroll', () => {
      el.classList.add('is-scrolling');
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        el.classList.remove('is-scrolling');
        hideTimer = null;
      }, SCROLLBAR_IDLE_HIDE_MS);
    }, { passive: true });
  }

  async function expandLeftPane() {
    if (!currentPaneSplitState.leftCollapsed) return currentPaneSplitState;
    const ratio = clampNumber(
      currentPaneSplitState.lastExpandedRatio || DEFAULT_LEFT_RATIO,
      MIN_LEFT_RATIO,
      MAX_LEFT_RATIO,
    );
    return persistPaneSplitState({
      leftRatio: roundRatio(ratio),
      leftCollapsed: false,
      lastExpandedRatio: roundRatio(ratio),
    });
  }

  async function collapseLeftPane() {
    if (currentPaneSplitState.leftCollapsed) return currentPaneSplitState;
    return persistPaneSplitState({
      leftRatio: 0,
      leftCollapsed: true,
      lastExpandedRatio: currentPaneSplitState.lastExpandedRatio || DEFAULT_LEFT_RATIO,
    });
  }

  async function toggleLeftPane() {
    return currentPaneSplitState.leftCollapsed ? expandLeftPane() : collapseLeftPane();
  }

  async function resetPaneSplit() {
    return persistPaneSplitState({
      leftRatio: DEFAULT_LEFT_RATIO,
      leftCollapsed: false,
      lastExpandedRatio: DEFAULT_LEFT_RATIO,
    });
  }

  function attachStorageSync() {
    if (storageListenerAttached || !globalScope.chrome?.storage?.onChanged?.addListener) return;
    storageListenerAttached = true;
    globalScope.chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const change = changes?.[PANE_SPLIT_STORAGE_KEY];
      if (!change || !change.newValue) return;
      currentPaneSplitState = normalizePaneSplitState(change.newValue);
      writeCachedPaneSplit(currentPaneSplitState);
      applyPaneSplitToDom(currentPaneSplitState);
    });
  }

  async function mountPaneSplit() {
    const { splitterEl, openTabsEl, rightRailEl } = getPaneElements();
    applyPaneSplitToDom(currentPaneSplitState);

    attachAutoHideScrollbar(openTabsEl);
    attachAutoHideScrollbar(rightRailEl);

    if (splitterEl && !paneSplitMounted) {
      splitterEl.addEventListener('pointerdown', handleSplitterPointerDown);
      splitterEl.addEventListener('pointermove', handleSplitterPointerMove);
      splitterEl.addEventListener('pointerup', handleSplitterPointerUp);
      splitterEl.addEventListener('pointercancel', handleSplitterPointerCancel);
      splitterEl.addEventListener('keydown', handleSplitterKeyDown);
      splitterEl.addEventListener('dblclick', handleSplitterDoubleClick);
      paneSplitMounted = true;
    }

    attachStorageSync();
    return loadPaneSplitLayout();
  }

  // Apply cached split immediately before first paint if DOM is already present
  if (globalScope.document?.getElementById?.('dashboardColumns')) {
    applyPaneSplitToDom(currentPaneSplitState);
  }

  const api = {
    PANE_SPLIT_STORAGE_KEY,
    PANE_SPLIT_LOCAL_CACHE_KEY,
    DEFAULT_LEFT_RATIO,
    MIN_LEFT_RATIO,
    MAX_LEFT_RATIO,
    MIN_LEFT_PX,
    MIN_RIGHT_PX,
    COLLAPSE_THRESHOLD_PX,
    EXPAND_THRESHOLD_PX,
    SCROLLBAR_IDLE_HIDE_MS,
    normalizePaneSplitState,
    computePaneSplitFromPointer,
    stepPaneSplitByKeyboard,
    applyPaneSplitToDom,
    syncSettingsToggle,
    loadPaneSplitLayout,
    savePaneSplitLayout: persistPaneSplitState,
    mountPaneSplit,
    expandLeftPane,
    collapseLeftPane,
    toggleLeftPane,
    resetPaneSplit,
    getPaneSplitState: () => normalizePaneSplitState(currentPaneSplitState),
  };

  globalScope.TabHarborPaneSplit = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
