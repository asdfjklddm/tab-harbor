'use strict';

/**
 * focus-redirect.js — early new-tab search focus without URL navigation
 *
 * IMPORTANT: Do NOT redirect the page via `location.replace` (or mutate the URL
 * via `history.replaceState`) on the new-tab override page. When an extension
 * overrides `newtab` via `chrome_url_overrides`, Chromium/Edge keep the tab's
 * `chrome://newtab/` or `edge://newtab/` so browser-native New Tab Page UI —
 * including the bookmarks/favorites bar in "Only on new tabs" mode
 * ("仅在新标签页显示收藏栏") — stays visible. Self-navigating to
 * `chrome-extension://.../index.html?focus=1` replaces that virtual URL and
 * immediately causes the browser to hide the bookmarks/favorites bar.
 *
 * Instead, claim focus directly on `DOMContentLoaded` whenever auto-focus is
 * enabled (not disabled via `tabHarborAutoFocusSearch = '0'` in localStorage),
 * without putting an unconditional `autofocus` attribute in static HTML.
 */

(function focusSearchOnReady() {
  let autoFocusDisabled = false;
  try {
    autoFocusDisabled = localStorage.getItem('tabHarborAutoFocusSearch') === '0';
  } catch { /* ignore */ }

  if (autoFocusDisabled) return;

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => {
      try {
        if (localStorage.getItem('tabHarborAutoFocusSearch') === '0') return;
      } catch { /* ignore */ }
      const input = document.getElementById('headerSearchInput');
      if (!input) return;
      const active = document.activeElement;
      const activeTag = active?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || active?.isContentEditable) {
        return;
      }
      input.focus({ preventScroll: true });
    }, { once: true });
  }
})();
