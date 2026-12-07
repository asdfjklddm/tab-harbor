'use strict';

/**
 * Browser preview shim for Tab Harbor when served outside a Chrome Extension context.
 * Only activates if real chrome.storage.local / chrome.tabs APIs are absent.
 */
(function installChromePreviewShim(globalScope) {
  const existingChrome = globalScope.chrome;
  if (
    existingChrome &&
    existingChrome.storage &&
    existingChrome.storage.local &&
    typeof existingChrome.storage.local.get === 'function' &&
    existingChrome.tabs &&
    typeof existingChrome.tabs.query === 'function'
  ) {
    return;
  }

  const STORAGE_PREFIX = 'tabHarborPreviewStorage:';

  function cloneValue(value) {
    if (value === undefined) return undefined;
    try {
      return typeof structuredClone === 'function'
        ? structuredClone(value)
        : JSON.parse(JSON.stringify(value));
    } catch {
      return value;
    }
  }

  function createEventEmitter() {
    const listeners = new Set();
    return {
      addListener(fn) {
        if (typeof fn === 'function') listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
      hasListener(fn) {
        return listeners.has(fn);
      },
      _emit(...args) {
        for (const fn of [...listeners]) {
          try {
            fn(...args);
          } catch (err) {
            console.warn('[tab-harbor-preview] listener error:', err);
          }
        }
      },
    };
  }

  // ---- chrome.storage ----
  const storageOnChanged = createEventEmitter();

  function createLocalStorageArea() {
    function readAll() {
      const result = {};
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const fullKey = localStorage.key(i);
          if (!fullKey || !fullKey.startsWith(STORAGE_PREFIX)) continue;
          const key = fullKey.slice(STORAGE_PREFIX.length);
          const raw = localStorage.getItem(fullKey);
          try {
            result[key] = JSON.parse(raw);
          } catch {
            result[key] = raw;
          }
        }
      } catch {
        // Ignore storage access errors in restricted frames
      }
      return result;
    }

    function readKey(key) {
      try {
        const raw = localStorage.getItem(STORAGE_PREFIX + key);
        if (raw === null) return undefined;
        return JSON.parse(raw);
      } catch {
        return undefined;
      }
    }

    function writeKey(key, value) {
      try {
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
      } catch {
        // Ignore quota errors
      }
    }

    function removeKey(key) {
      try {
        localStorage.removeItem(STORAGE_PREFIX + key);
      } catch {
        // Ignore
      }
    }

    return {
      async get(keys) {
        if (keys == null) return readAll();
        if (typeof keys === 'string') {
          const val = readKey(keys);
          return val === undefined ? {} : { [keys]: cloneValue(val) };
        }
        if (Array.isArray(keys)) {
          const out = {};
          for (const key of keys) {
            const val = readKey(String(key));
            if (val !== undefined) out[key] = cloneValue(val);
          }
          return out;
        }
        if (typeof keys === 'object') {
          const out = {};
          for (const [key, fallback] of Object.entries(keys)) {
            const val = readKey(key);
            out[key] = val === undefined ? cloneValue(fallback) : cloneValue(val);
          }
          return out;
        }
        return {};
      },
      async set(items) {
        if (!items || typeof items !== 'object') return;
        const changes = {};
        for (const [key, newValue] of Object.entries(items)) {
          const oldValue = readKey(key);
          const stored = cloneValue(newValue);
          writeKey(key, stored);
          changes[key] = { oldValue, newValue: cloneValue(stored) };
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged._emit(changes, 'local');
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const rawKey of list) {
          const key = String(rawKey);
          const oldValue = readKey(key);
          removeKey(key);
          if (oldValue !== undefined) {
            changes[key] = { oldValue };
          }
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged._emit(changes, 'local');
        }
      },
      async clear() {
        const all = readAll();
        const changes = {};
        for (const [key, oldValue] of Object.entries(all)) {
          removeKey(key);
          changes[key] = { oldValue };
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged._emit(changes, 'local');
        }
      },
    };
  }

  function createMemoryStorageArea(areaName) {
    const map = new Map();
    return {
      async get(keys) {
        if (keys == null) {
          const all = {};
          for (const [k, v] of map.entries()) all[k] = cloneValue(v);
          return all;
        }
        if (typeof keys === 'string') {
          return map.has(keys) ? { [keys]: cloneValue(map.get(keys)) } : {};
        }
        if (Array.isArray(keys)) {
          const out = {};
          for (const key of keys) {
            if (map.has(key)) out[key] = cloneValue(map.get(key));
          }
          return out;
        }
        if (typeof keys === 'object') {
          const out = {};
          for (const [key, fallback] of Object.entries(keys)) {
            out[key] = map.has(key) ? cloneValue(map.get(key)) : cloneValue(fallback);
          }
          return out;
        }
        return {};
      },
      async set(items) {
        if (!items || typeof items !== 'object') return;
        const changes = {};
        for (const [key, newValue] of Object.entries(items)) {
          const oldValue = map.has(key) ? cloneValue(map.get(key)) : undefined;
          const stored = cloneValue(newValue);
          map.set(key, stored);
          changes[key] = { oldValue, newValue: cloneValue(stored) };
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged._emit(changes, areaName);
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const rawKey of list) {
          const key = String(rawKey);
          if (map.has(key)) {
            changes[key] = { oldValue: cloneValue(map.get(key)) };
            map.delete(key);
          }
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged._emit(changes, areaName);
        }
      },
      async clear() {
        const changes = {};
        for (const [key, oldValue] of map.entries()) {
          changes[key] = { oldValue: cloneValue(oldValue) };
        }
        map.clear();
        if (Object.keys(changes).length > 0) {
          storageOnChanged._emit(changes, areaName);
        }
      },
    };
  }

  // ---- chrome.tabs / chrome.tabGroups / chrome.windows ----
  const DEFAULT_WINDOW_ID = 1;
  let nextWindowId = 2;
  let nextTabId = 200;
  let nextGroupId = 30;

  const dashboardUrl = (globalScope.location && globalScope.location.href) || 'http://localhost:3000/';

  const tabGroupsList = [
    {
      id: 21,
      windowId: DEFAULT_WINDOW_ID,
      title: 'Reading Desk',
      color: 'green',
      collapsed: false,
    },
  ];

  const tabsList = [
    {
      id: 1,
      windowId: DEFAULT_WINDOW_ID,
      index: 0,
      active: true,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Tab Harbor',
      url: dashboardUrl,
      favIconUrl: '',
    },
    {
      id: 101,
      windowId: DEFAULT_WINDOW_ID,
      index: 1,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'MDN Web Docs — CSS Grid Layout',
      url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout',
      favIconUrl: '',
    },
    {
      id: 102,
      windowId: DEFAULT_WINDOW_ID,
      index: 2,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'MDN Web Docs — Web Storage API',
      url: 'https://developer.mozilla.org/en-US/docs/Web/API/Web_Storage_API',
      favIconUrl: '',
    },
    {
      id: 103,
      windowId: DEFAULT_WINDOW_ID,
      index: 3,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'GitHub — V-IOLE-T/tab-harbor',
      url: 'https://github.com/V-IOLE-T/tab-harbor',
      favIconUrl: '',
    },
    {
      id: 104,
      windowId: DEFAULT_WINDOW_ID,
      index: 4,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'GitHub — Pull Requests & Issues',
      url: 'https://github.com/V-IOLE-T/tab-harbor/issues',
      favIconUrl: '',
    },
    {
      id: 105,
      windowId: DEFAULT_WINDOW_ID,
      index: 5,
      active: false,
      pinned: false,
      discarded: false,
      groupId: 21,
      title: 'The Craft of Typography — Practical Typography',
      url: 'https://practicaltypography.com/',
      favIconUrl: '',
    },
    {
      id: 106,
      windowId: DEFAULT_WINDOW_ID,
      index: 6,
      active: false,
      pinned: false,
      discarded: false,
      groupId: 21,
      title: 'Wikipedia — Information Architecture',
      url: 'https://en.wikipedia.org/wiki/Information_architecture',
      favIconUrl: '',
    },
    {
      id: 107,
      windowId: DEFAULT_WINDOW_ID,
      index: 7,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Chrome Extensions — Manifest V3 Reference',
      url: 'https://developer.chrome.com/docs/extensions/reference/api/tabs',
      favIconUrl: '',
    },
    {
      id: 108,
      windowId: DEFAULT_WINDOW_ID,
      index: 8,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Chrome Extensions — Tab Groups API',
      url: 'https://developer.chrome.com/docs/extensions/reference/api/tabGroups',
      favIconUrl: '',
    },
    {
      id: 109,
      windowId: DEFAULT_WINDOW_ID,
      index: 9,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Web.dev — Designing Accessible Split Panes',
      url: 'https://web.dev/articles/building-a-split-button-component',
      favIconUrl: '',
    },
    {
      id: 110,
      windowId: DEFAULT_WINDOW_ID,
      index: 10,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Web.dev — Learn CSS Overflow & Scroll',
      url: 'https://web.dev/learn/css/overflow',
      favIconUrl: '',
    },
    {
      id: 111,
      windowId: DEFAULT_WINDOW_ID,
      index: 11,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Node.js — Built-in Test Runner Documentation',
      url: 'https://nodejs.org/api/test.html',
      favIconUrl: '',
    },
    {
      id: 112,
      windowId: DEFAULT_WINDOW_ID,
      index: 12,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'Node.js — File System Promises API',
      url: 'https://nodejs.org/api/fs.html',
      favIconUrl: '',
    },
    {
      id: 113,
      windowId: DEFAULT_WINDOW_ID,
      index: 13,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'W3C WAI-ARIA — Window Splitter Pattern',
      url: 'https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/',
      favIconUrl: '',
    },
    {
      id: 114,
      windowId: DEFAULT_WINDOW_ID,
      index: 14,
      active: false,
      pinned: false,
      discarded: false,
      groupId: -1,
      title: 'W3C — CSS Overscroll Behavior Module',
      url: 'https://www.w3.org/TR/css-overscroll-1/',
      favIconUrl: '',
    },
  ];

  const sampleHistory = [
    { id: 'h1', url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter', title: 'backdrop-filter - CSS | MDN', lastVisitTime: Date.now() - 3600_000, visitCount: 5 },
    { id: 'h2', url: 'https://github.com/V-IOLE-T/tab-harbor', title: 'GitHub — V-IOLE-T/tab-harbor', lastVisitTime: Date.now() - 7200_000, visitCount: 12 },
    { id: 'h3', url: 'https://en.wikipedia.org/wiki/Quiet_design', title: 'Wikipedia — Design Principles', lastVisitTime: Date.now() - 86400_000, visitCount: 3 },
    { id: 'h4', url: 'https://practicaltypography.com/summary-of-key-rules.html', title: 'Summary of key rules | Practical Typography', lastVisitTime: Date.now() - 172800_000, visitCount: 4 },
  ];

  const tabsOnCreated = createEventEmitter();
  const tabsOnRemoved = createEventEmitter();
  const tabsOnUpdated = createEventEmitter();
  const tabsOnMoved = createEventEmitter();
  const tabsOnActivated = createEventEmitter();
  const tabsOnAttached = createEventEmitter();
  const tabsOnDetached = createEventEmitter();
  const tabsOnReplaced = createEventEmitter();

  const tabGroupsOnCreated = createEventEmitter();
  const tabGroupsOnUpdated = createEventEmitter();
  const tabGroupsOnRemoved = createEventEmitter();

  const runtimeOnMessage = createEventEmitter();
  const runtimeOnInstalled = createEventEmitter();
  const runtimeOnStartup = createEventEmitter();

  function reindexWindow(windowId) {
    let idx = 0;
    for (const tab of tabsList) {
      if (tab.windowId === windowId) {
        tab.index = idx++;
      }
    }
  }

  function cleanupEmptyGroups() {
    for (let i = tabGroupsList.length - 1; i >= 0; i -= 1) {
      const group = tabGroupsList[i];
      const hasMembers = tabsList.some(t => t.groupId === group.id);
      if (!hasMembers) {
        tabGroupsList.splice(i, 1);
        tabGroupsOnRemoved._emit(cloneValue(group));
      }
    }
  }

  function notifyTabsChanged() {
    runtimeOnMessage._emit({ type: 'tabsChanged' }, {}, () => {});
  }

  const tabsApi = {
    TAB_ID_NONE: -1,
    async query(queryInfo = {}) {
      return tabsList
        .filter(tab => {
          if (queryInfo.active !== undefined && tab.active !== queryInfo.active) return false;
          if (queryInfo.pinned !== undefined && tab.pinned !== queryInfo.pinned) return false;
          if (queryInfo.currentWindow && tab.windowId !== DEFAULT_WINDOW_ID) return false;
          if (queryInfo.windowId !== undefined && queryInfo.windowId >= 0 && tab.windowId !== queryInfo.windowId) return false;
          if (queryInfo.groupId !== undefined && tab.groupId !== queryInfo.groupId) return false;
          if (queryInfo.url && typeof queryInfo.url === 'string' && tab.url !== queryInfo.url) return false;
          return true;
        })
        .map(cloneValue);
    },
    async get(tabId) {
      const found = tabsList.find(t => t.id === Number(tabId));
      if (!found) throw new Error(`No tab with id: ${tabId}`);
      return cloneValue(found);
    },
    async getCurrent() {
      const current = tabsList.find(t => t.id === 1);
      return current ? cloneValue(current) : undefined;
    },
    async create(createProperties = {}) {
      const windowId = createProperties.windowId != null ? Number(createProperties.windowId) : DEFAULT_WINDOW_ID;
      const url = String(createProperties.url || 'about:blank');
      let derivedTitle = url;
      try {
        const parsed = new URL(url);
        derivedTitle = parsed.hostname + (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '');
      } catch {
        // keep url as title
      }
      const tab = {
        id: nextTabId++,
        windowId,
        index: tabsList.filter(t => t.windowId === windowId).length,
        active: Boolean(createProperties.active),
        pinned: Boolean(createProperties.pinned),
        discarded: false,
        groupId: -1,
        title: createProperties.title || derivedTitle,
        url,
        favIconUrl: '',
      };
      if (tab.active) {
        for (const existing of tabsList) {
          if (existing.windowId === windowId) existing.active = false;
        }
      }
      tabsList.push(tab);
      reindexWindow(windowId);
      const copy = cloneValue(tab);
      tabsOnCreated._emit(copy);
      notifyTabsChanged();
      return copy;
    },
    async update(tabId, updateProperties = {}) {
      const id = Number(tabId);
      const tab = tabsList.find(t => t.id === id);
      if (!tab) throw new Error(`No tab with id: ${tabId}`);

      // Keep the preview dashboard tab intact if navigation is requested on it
      if (id === 1 && updateProperties.url) {
        return tabsApi.create({ url: updateProperties.url, active: false, windowId: tab.windowId });
      }

      const changeInfo = {};
      if (updateProperties.url !== undefined && updateProperties.url !== tab.url) {
        tab.url = String(updateProperties.url);
        changeInfo.url = tab.url;
      }
      if (updateProperties.pinned !== undefined && Boolean(updateProperties.pinned) !== tab.pinned) {
        tab.pinned = Boolean(updateProperties.pinned);
        changeInfo.pinned = tab.pinned;
      }
      if (updateProperties.active === true) {
        for (const existing of tabsList) {
          if (existing.windowId === tab.windowId) existing.active = existing.id === tab.id;
        }
        tabsOnActivated._emit({ tabId: tab.id, windowId: tab.windowId });
      }
      const copy = cloneValue(tab);
      if (Object.keys(changeInfo).length > 0) {
        tabsOnUpdated._emit(tab.id, changeInfo, copy);
      }
      notifyTabsChanged();
      return copy;
    },
    async remove(tabIds) {
      const ids = (Array.isArray(tabIds) ? tabIds : [tabIds]).map(Number);
      const touchedWindows = new Set();
      for (const id of ids) {
        if (id === 1) continue; // Keep preview dashboard alive
        const idx = tabsList.findIndex(t => t.id === id);
        if (idx === -1) continue;
        const [removed] = tabsList.splice(idx, 1);
        touchedWindows.add(removed.windowId);
        tabsOnRemoved._emit(id, { windowId: removed.windowId, isWindowClosing: false });
      }
      for (const wid of touchedWindows) reindexWindow(wid);
      cleanupEmptyGroups();
      notifyTabsChanged();
    },
    async move(tabIds, moveProperties = {}) {
      const ids = (Array.isArray(tabIds) ? tabIds : [tabIds]).map(Number);
      const moved = [];
      for (const id of ids) {
        const currentIdx = tabsList.findIndex(t => t.id === id);
        if (currentIdx === -1) continue;
        const [tab] = tabsList.splice(currentIdx, 1);
        const fromIndex = tab.index;
        if (moveProperties.windowId != null) tab.windowId = Number(moveProperties.windowId);
        const targetIndex = Number.isInteger(moveProperties.index) && moveProperties.index >= 0
          ? Math.min(moveProperties.index, tabsList.length)
          : tabsList.length;
        tabsList.splice(targetIndex, 0, tab);
        reindexWindow(tab.windowId);
        tabsOnMoved._emit(tab.id, { windowId: tab.windowId, fromIndex, toIndex: tab.index });
        moved.push(cloneValue(tab));
      }
      notifyTabsChanged();
      return Array.isArray(tabIds) ? moved : (moved[0] || null);
    },
    async group(options = {}) {
      const ids = (Array.isArray(options.tabIds) ? options.tabIds : [options.tabIds])
        .map(Number)
        .filter(id => tabsList.some(t => t.id === id));
      if (ids.length === 0) throw new Error('No valid tabs to group');

      let groupId = options.groupId != null ? Number(options.groupId) : null;
      let group = groupId != null ? tabGroupsList.find(g => g.id === groupId) : null;

      if (!group) {
        const firstTab = tabsList.find(t => t.id === ids[0]);
        groupId = nextGroupId++;
        group = {
          id: groupId,
          windowId: options.createProperties?.windowId ?? firstTab?.windowId ?? DEFAULT_WINDOW_ID,
          title: '',
          color: 'grey',
          collapsed: false,
        };
        tabGroupsList.push(group);
        tabGroupsOnCreated._emit(cloneValue(group));
      }

      for (const id of ids) {
        const tab = tabsList.find(t => t.id === id);
        if (tab) {
          tab.groupId = group.id;
          tabsOnUpdated._emit(tab.id, { groupId: tab.groupId }, cloneValue(tab));
        }
      }
      cleanupEmptyGroups();
      notifyTabsChanged();
      return group.id;
    },
    async ungroup(tabIds) {
      const ids = (Array.isArray(tabIds) ? tabIds : [tabIds]).map(Number);
      for (const id of ids) {
        const tab = tabsList.find(t => t.id === id);
        if (tab && tab.groupId !== -1) {
          tab.groupId = -1;
          tabsOnUpdated._emit(tab.id, { groupId: -1 }, cloneValue(tab));
        }
      }
      cleanupEmptyGroups();
      notifyTabsChanged();
    },
    async discard(tabId) {
      const tab = tabsList.find(t => t.id === Number(tabId));
      if (!tab) throw new Error(`No tab with id: ${tabId}`);
      tab.discarded = true;
      const copy = cloneValue(tab);
      tabsOnUpdated._emit(tab.id, { discarded: true }, copy);
      notifyTabsChanged();
      return copy;
    },
    onCreated: tabsOnCreated,
    onRemoved: tabsOnRemoved,
    onUpdated: tabsOnUpdated,
    onMoved: tabsOnMoved,
    onActivated: tabsOnActivated,
    onAttached: tabsOnAttached,
    onDetached: tabsOnDetached,
    onReplaced: tabsOnReplaced,
  };

  const tabGroupsApi = {
    TAB_GROUP_ID_NONE: -1,
    async query(queryInfo = {}) {
      return tabGroupsList
        .filter(group => {
          if (queryInfo.windowId !== undefined && queryInfo.windowId >= 0 && group.windowId !== queryInfo.windowId) return false;
          if (queryInfo.title !== undefined && group.title !== queryInfo.title) return false;
          if (queryInfo.color !== undefined && group.color !== queryInfo.color) return false;
          if (queryInfo.collapsed !== undefined && group.collapsed !== queryInfo.collapsed) return false;
          return true;
        })
        .map(cloneValue);
    },
    async get(groupId) {
      const found = tabGroupsList.find(g => g.id === Number(groupId));
      if (!found) throw new Error(`No group with id: ${groupId}`);
      return cloneValue(found);
    },
    async update(groupId, updateProperties = {}) {
      const group = tabGroupsList.find(g => g.id === Number(groupId));
      if (!group) throw new Error(`No group with id: ${groupId}`);
      if (updateProperties.title !== undefined) group.title = String(updateProperties.title);
      if (updateProperties.color !== undefined) group.color = String(updateProperties.color);
      if (updateProperties.collapsed !== undefined) group.collapsed = Boolean(updateProperties.collapsed);
      const copy = cloneValue(group);
      tabGroupsOnUpdated._emit(copy);
      notifyTabsChanged();
      return copy;
    },
    onCreated: tabGroupsOnCreated,
    onUpdated: tabGroupsOnUpdated,
    onRemoved: tabGroupsOnRemoved,
  };

  const windowsApi = {
    WINDOW_ID_CURRENT: -2,
    async getCurrent() {
      return { id: DEFAULT_WINDOW_ID, focused: true, type: 'normal', state: 'normal' };
    },
    async create(createData = {}) {
      const id = nextWindowId++;
      const urls = createData.url
        ? (Array.isArray(createData.url) ? createData.url : [createData.url])
        : [];
      const createdTabs = [];
      for (const url of urls) {
        createdTabs.push(await tabsApi.create({ url, windowId: id, active: createdTabs.length === 0 }));
      }
      return { id, focused: Boolean(createData.focused ?? true), type: 'normal', state: 'normal', tabs: createdTabs };
    },
    async update(windowId, updateInfo = {}) {
      return { id: Number(windowId), focused: Boolean(updateInfo.focused ?? true), type: 'normal', state: 'normal' };
    },
  };

  const historyApi = {
    async search(query = {}) {
      const needle = String(query.text || '').trim().toLowerCase();
      const maxResults = Number(query.maxResults) || 50;
      const combined = [
        ...sampleHistory,
        ...tabsList
          .filter(t => t.id !== 1 && /^https?:\/\//i.test(t.url))
          .map(t => ({
            id: `tab-${t.id}`,
            url: t.url,
            title: t.title,
            lastVisitTime: Date.now(),
            visitCount: 2,
          })),
      ];
      const filtered = needle
        ? combined.filter(item =>
            item.title.toLowerCase().includes(needle) ||
            item.url.toLowerCase().includes(needle))
        : combined;
      return filtered.slice(0, maxResults).map(cloneValue);
    },
  };

  const searchApi = {
    async query(queryInfo = {}) {
      const text = String(queryInfo.text || '').trim();
      if (!text) return;
      const url = `https://www.google.com/search?q=${encodeURIComponent(text)}`;
      await tabsApi.create({ url, title: `Search: ${text}`, active: false });
    },
  };

  const runtimeApi = {
    id: 'tab-harbor-web-preview',
    getURL(relativePath = '') {
      return '/' + String(relativePath || '').replace(/^\/+/, '');
    },
    async sendMessage() {
      return { ok: true };
    },
    onMessage: runtimeOnMessage,
    onInstalled: runtimeOnInstalled,
    onStartup: runtimeOnStartup,
  };

  const actionApi = {
    async setBadgeText() {},
  };

  globalScope.chrome = {
    ...(existingChrome || {}),
    storage: {
      local: createLocalStorageArea(),
      session: createMemoryStorageArea('session'),
      onChanged: storageOnChanged,
    },
    tabs: tabsApi,
    tabGroups: tabGroupsApi,
    windows: windowsApi,
    history: historyApi,
    search: searchApi,
    runtime: runtimeApi,
    action: actionApi,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
