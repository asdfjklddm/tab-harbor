'use strict';

/**
 * focus-redirect.js — new-tab focus workaround
 *
 * Chrome's documented behavior: when the user creates a NEW tab (Ctrl+T), the
 * address bar always receives focus first, and a new-tab override page cannot
 * reliably claim it. Refreshing or navigating to the same page does NOT trigger
 * that behavior, which is why a plain focus() call works after a reload but
 * not after Ctrl+T.
 *
 * The community-verified workaround (Stack Overflow 16684663) is to force one
 * self-navigation: loading the page with a `?focus=1` query makes it a
 * navigated page instead of a freshly-created new-tab page, after which Chrome
 * no longer pins focus to the address bar and focus() takes effect.
 *
 * This script must run after the startup theme and before dashboard scripts so
 * the redirect happens before any dashboard logic runs. When the user turns off
 * auto-focus search (mirrored as `tabHarborAutoFocusSearch = '0'` in
 * localStorage), neither the self-navigation nor early focus runs.
 */

(function focusRedirectOnce() {
  let autoFocusDisabled = false;
  try {
    autoFocusDisabled = localStorage.getItem('tabHarborAutoFocusSearch') === '0';
  } catch { /* ignore */ }

  if (autoFocusDisabled) return;

  if (location.search.indexOf('focus=1') === -1) {
    const target = `${location.pathname}?focus=1${location.hash}`;
    location.replace(target);
    return;
  }

  // On the post-redirect load (?focus=1), claim focus as soon as the search
  // input enters the DOM — without putting an unconditional `autofocus`
  // attribute in static HTML that would also fire when auto-focus is disabled.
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
