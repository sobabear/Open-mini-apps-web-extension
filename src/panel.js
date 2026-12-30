import {
  CATALOG_URL,
  DIRECTORY_URL,
  appIconUrl,
  appScreenshotUrls,
  appTabPatterns,
  catalogUpdates,
  categoryCounts,
  categoryLabel,
  filterApps,
  httpsUrl,
  isNewerOrEqual,
  launchUrl,
  localized,
  markAppSeen,
  mergeRecent,
  openCatalog,
  versionsFromApps,
} from './catalog.js';

const STORAGE_KEYS = { catalog: 'catalog', recent: 'recent', seen: 'seen' };
const MAX_RECENT = 5;

const message = (key, substitutions) => chrome.i18n.getMessage(key, substitutions) || key;
const uiLocale = chrome.i18n.getUILanguage() || 'en';

const state = {
  catalog: null,
  recent: [],
  seen: null,
  updates: { statuses: {}, count: 0 },
  query: '',
  category: 'all',
  offlineOnly: false,
  noDataCollection: false,
  visible: [],
  detailId: '',
  loading: true,
  refreshing: false,
  error: '',
};

const nodes = {
  title: document.getElementById('app-title'),
  status: document.getElementById('status'),
  refresh: document.getElementById('refresh'),
  banner: document.getElementById('banner'),
  browse: document.getElementById('browse'),
  search: document.getElementById('search'),
  categories: document.getElementById('categories'),
  filters: document.getElementById('filters'),
  filterOffline: document.getElementById('filter-offline'),
  filterNoData: document.getElementById('filter-no-data'),
  recentSection: document.getElementById('recent-section'),
  recentTitle: document.getElementById('recent-title'),
  recent: document.getElementById('recent'),
  resultsTitle: document.getElementById('results-title'),
  resultsCount: document.getElementById('results-count'),
  apps: document.getElementById('apps'),
  empty: document.getElementById('empty'),
  emptyText: document.getElementById('empty-text'),
  clearFilters: document.getElementById('clear-filters'),
  directoryLink: document.getElementById('directory-link'),
  detail: document.getElementById('detail'),
  detailBack: document.getElementById('detail-back'),
  detailBackLabel: document.getElementById('detail-back-label'),
  detailContent: document.getElementById('detail-content'),
  live: document.getElementById('live'),
};

let categoryCountNodes = new Map();

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

function chevronIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M9 6l6 6-6 6');
  svg.append(path);
  return svg;
}

const apps = () => (Array.isArray(state.catalog?.payload?.apps) ? state.catalog.payload.apps : []);
const categories = () => (Array.isArray(state.catalog?.payload?.categories) ? state.catalog.payload.categories : []);
const visibleRows = () => Array.from(nodes.apps.querySelectorAll('.app-row'));

function formatTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  try {
    return new Intl.DateTimeFormat(uiLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function safeTint(value) {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : '#4f7cff';
}

function initialOf(name) {
  const text = String(name || '?').trim();
  return text ? Array.from(text)[0].toUpperCase() : '?';
}

function appIcon(app, name) {
  const wrap = el('span', { class: 'app-icon' });
  wrap.style.setProperty('--tint', safeTint(app?.icon?.tint));
  const fallback = () => {
    wrap.replaceChildren(el('span', { class: 'app-initial', 'aria-hidden': 'true', text: initialOf(name) }));
  };
  const url = appIconUrl(app);
  if (!url) {
    fallback();
    return wrap;
  }
  const image = el('img', {
    src: url,
    alt: '',
    width: 36,
    height: 36,
    loading: 'lazy',
    decoding: 'async',
    referrerpolicy: 'no-referrer',
  });
  image.addEventListener('error', fallback, { once: true });
  wrap.append(image);
  return wrap;
}

function applyStaticText() {
  document.documentElement.lang = uiLocale.split(/[-_]/)[0];
  document.title = message('extName');
  nodes.title.textContent = message('extName');
  nodes.search.placeholder = message('searchPlaceholder');
  nodes.search.setAttribute('aria-label', message('searchLabel'));
  nodes.refresh.setAttribute('aria-label', message('refreshLabel'));
  nodes.refresh.title = message('refreshLabel');
  nodes.categories.setAttribute('aria-label', message('categoriesLabel'));
  nodes.filters.setAttribute('aria-label', message('filtersLabel'));
  nodes.filterOffline.textContent = message('offlineReadyFilter');
  nodes.filterNoData.textContent = message('noDataFilter');
  nodes.recentTitle.textContent = message('recentlyOpened');
  nodes.emptyText.textContent = message('noResults');
  nodes.clearFilters.textContent = message('clearFilters');
  nodes.directoryLink.textContent = message('openDirectory');
  nodes.directoryLink.href = DIRECTORY_URL;
  nodes.detailBackLabel.textContent = message('back');
}

function renderStatus() {
  nodes.status.className = 'status';
  if (state.refreshing) {
    nodes.status.textContent = message('statusRefreshing');
    return;
  }
  if (!state.catalog) {
    nodes.status.textContent = '';
    return;
  }
  const when = formatTime(state.catalog.fetchedAt);
  if (state.error) {
    nodes.status.classList.add('cached');
    nodes.status.textContent = message('statusCached', [when]);
  } else {
    nodes.status.classList.add('verified');
    nodes.status.textContent = message('statusVerified', [when]);
  }
}

function renderBanner() {
  const banner = nodes.banner;
  banner.replaceChildren();
  banner.className = 'banner';
  banner.hidden = true;
  banner.removeAttribute('title');
  if (state.error && state.catalog) {
    banner.hidden = false;
    banner.classList.add('warning');
    banner.textContent = message('offlineNotice');
    banner.title = state.error;
    return;
  }
  if (state.error && !state.catalog && !state.refreshing) {
    banner.hidden = false;
    banner.classList.add('danger');
    banner.append(
      el('span', { text: message('loadError') }),
      el('button', { type: 'button', class: 'retry', text: message('retry') }),
    );
    banner.lastElementChild.addEventListener('click', () => refresh());
    banner.title = state.error;
    return;
  }
  if (!state.catalog && (state.loading || state.refreshing)) {
    banner.hidden = false;
    banner.textContent = message('loading');
  }
}

function renderCategories() {
  const payloadCategories = categories();
  if (state.category !== 'all' && !payloadCategories.some((item) => item && item.id === state.category)) {
    state.category = 'all';
  }
  const items = [
    { id: 'all', label: message('allCategory') },
    ...payloadCategories
      .filter(Boolean)
      .map((item) => ({
        id: item.id,
        label: localized(item.name, uiLocale) || item.id,
      })),
  ];
  nodes.categories.replaceChildren();
  categoryCountNodes = new Map();
  for (const item of items) {
    const count = el('span', { class: 'chip-count' });
    const button = el(
      'button',
      {
        type: 'button',
        class: 'chip',
        'aria-pressed': state.category === item.id ? 'true' : 'false',
      },
      el('span', { class: 'chip-label', text: item.label }),
      ' ',
      count,
    );
    categoryCountNodes.set(item.id, count);
    button.addEventListener('click', () => {
      if (state.category === item.id) return;
      state.category = item.id;
      renderCategories();
      renderApps();
      updateCategoryCounts();
    });
    nodes.categories.append(button);
  }
  nodes.categories.hidden = items.length <= 1;
}

function renderFilters() {
  nodes.filterOffline.setAttribute('aria-pressed', state.offlineOnly ? 'true' : 'false');
  nodes.filterNoData.setAttribute('aria-pressed', state.noDataCollection ? 'true' : 'false');
}

function updateCategoryCounts() {
  const counts = categoryCounts(apps(), {
    query: state.query,
    locale: uiLocale,
    categories: categories(),
    offlineOnly: state.offlineOnly,
    noDataCollection: state.noDataCollection,
  });
  for (const [id, node] of categoryCountNodes) {
    node.textContent = String(counts[id] ?? 0);
  }
}

function renderRecent() {
  const byId = new Map(apps().map((app) => [app.id, app]));
  const items = state.recent
    .map((id) => byId.get(id))
    .filter((app) => app && app.status === 'published' && typeof app.webUrl === 'string' && app.webUrl !== '');
  nodes.recentSection.hidden = items.length === 0;
  nodes.recent.replaceChildren();
  for (const app of items) {
    const name = localized(app.name, uiLocale) || app.slug || app.id;
    const chip = el(
      'button',
      { type: 'button', class: 'recent-chip', title: name },
      appIcon(app, name),
      el('span', { class: 'recent-chip-name', text: name }),
    );
    chip.addEventListener('click', () => openApp(app));
    nodes.recent.append(chip);
  }
}

function updateBadge(app) {
  const status = state.updates.statuses[app.id];
  if (status === 'new') {
    return el('span', { class: 'badge new', text: message('newBadge'), title: message('newBadgeTitle') });
  }
  if (status === 'updated') {
    return el('span', { class: 'badge updated', text: message('updatedBadge'), title: message('updatedBadgeTitle') });
  }
  return null;
}

function offlineBadge(app) {
  if (app.offline !== 'full') return null;
  return el('span', { class: 'badge', text: message('offlineBadge'), title: message('offlineBadgeTitle') });
}

function appItem(app) {
  const name = localized(app.name, uiLocale) || app.slug || app.id;
  const subtitle = localized(app.subtitle, uiLocale);
  const description = localized(app.description, uiLocale);
  const row = el(
    'button',
    { type: 'button', class: 'app-row', 'data-app-id': app.id, title: description || name },
    appIcon(app, name),
    el(
      'span',
      { class: 'app-text' },
      el('span', { class: 'app-name', text: name }),
      subtitle ? el('span', { class: 'app-subtitle', text: subtitle }) : null,
    ),
    el('span', { class: 'app-badges' }, updateBadge(app), offlineBadge(app)),
  );
  row.addEventListener('click', () => openApp(app));
  const detailsLabel = message('detailsLabel', [name]);
  const details = el(
    'button',
    {
      type: 'button',
      class: 'details-button',
      'data-app-id': app.id,
      'aria-label': detailsLabel,
      title: detailsLabel,
    },
    chevronIcon(),
  );
  details.addEventListener('click', () => openDetail(app));
  return el('div', { class: 'app-item' }, row, details);
}

function visibleApps() {
  return filterApps(apps(), {
    query: state.query,
    category: state.category,
    locale: uiLocale,
    categories: categories(),
    offlineOnly: state.offlineOnly,
    noDataCollection: state.noDataCollection,
  });
}

function renderApps() {
  const payloadCategories = categories();
  const visible = visibleApps();
  state.visible = visible;
  nodes.resultsTitle.textContent =
    state.category === 'all'
      ? message('allApps')
      : categoryLabel(payloadCategories, state.category, uiLocale) || message('allApps');
  nodes.resultsCount.textContent = message('appCount', [String(visible.length)]);
  nodes.apps.replaceChildren();
  for (const app of visible) nodes.apps.append(appItem(app));
  const hasFilters =
    state.query !== '' || state.category !== 'all' || state.offlineOnly || state.noDataCollection;
  nodes.empty.hidden = !state.catalog || visible.length > 0;
  nodes.clearFilters.hidden = !hasFilters;
}

function detailSection(title, ...children) {
  return el(
    'section',
    { class: 'detail-section' },
    el('h3', { class: 'detail-section-title', text: title }),
    ...children,
  );
}

function factRow(label, value) {
  if (!value) return null;
  return el('div', { class: 'fact' }, el('dt', { text: label }), el('dd', { text: value }));
}

function offlineDescription(app) {
  if (app.offline === 'full') return message('offlineFull');
  if (app.offline === 'partial') return message('offlinePartial');
  if (app.offline === 'none') return message('offlineNone');
  return '';
}

function renderDetail(app) {
  const name = localized(app.name, uiLocale) || app.slug || app.id;
  const subtitle = localized(app.subtitle, uiLocale);
  const description = localized(app.description, uiLocale);
  const releaseNotes = localized(app.releaseNotes, uiLocale);
  const privacySummary = localized(app.privacy?.summary, uiLocale);
  const category = categoryLabel(categories(), app.category, uiLocale);
  const screenshots = appScreenshotUrls(app);
  const canonical = httpsUrl(app.canonicalUrl);
  nodes.detailContent.replaceChildren();

  const openButton = el('button', { type: 'button', class: 'primary-button', text: message('openApp') });
  openButton.addEventListener('click', () => openApp(app));

  const titleRow = el('div', {
    class: 'detail-title-row',
  });
  titleRow.append(el('h2', { id: 'detail-name', class: 'detail-name', text: name }));
  const badges = [updateBadge(app), offlineBadge(app)].filter(Boolean);
  if (badges.length > 0) titleRow.append(el('span', { class: 'app-badges' }, badges));

  const header = el(
    'div',
    { class: 'detail-head' },
    appIcon(app, name),
    el(
      'div',
      { class: 'detail-heading' },
      titleRow,
      subtitle ? el('p', { class: 'detail-subtitle', text: subtitle }) : null,
    ),
  );
  nodes.detailContent.append(header, openButton);

  if (screenshots.length > 0) {
    const strip = el('div', { class: 'shots' });
    screenshots.forEach((url, index) => {
      const image = el('img', {
        class: 'shot',
        src: url,
        alt: message('screenshotAlt', [name, String(index + 1)]),
        loading: 'lazy',
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      });
      image.addEventListener('error', () => image.remove(), { once: true });
      strip.append(image);
    });
    nodes.detailContent.append(detailSection(message('screenshotsTitle'), strip));
  }

  if (description) {
    nodes.detailContent.append(
      detailSection(message('aboutTitle'), el('p', { class: 'detail-text', text: description })),
    );
  }

  if (releaseNotes) {
    nodes.detailContent.append(
      detailSection(message('releaseNotesTitle'), el('p', { class: 'detail-text', text: releaseNotes })),
    );
  }

  const privacyChildren = [];
  if (typeof app.privacy?.collectsData === 'boolean') {
    privacyChildren.push(
      el('p', {
        class: `privacy-flag ${app.privacy.collectsData ? 'collects' : 'clean'}`,
        text: app.privacy.collectsData ? message('privacyCollects') : message('privacyNoData'),
      }),
    );
  }
  if (privacySummary) {
    privacyChildren.push(el('p', { class: 'detail-text', text: privacySummary }));
  }
  if (privacyChildren.length > 0) {
    nodes.detailContent.append(detailSection(message('privacyTitle'), privacyChildren));
  }

  const facts = el('dl', { class: 'facts' });
  const factItems = [
    factRow(message('versionLabel'), typeof app.version === 'string' ? app.version : ''),
    factRow(message('categoryLabel'), category),
    factRow(message('offlineLabel'), offlineDescription(app)),
    factRow(message('ageRatingLabel'), typeof app.ageRating === 'string' ? app.ageRating : ''),
    factRow(
      message('permissionsLabel'),
      Array.isArray(app.permissions) && app.permissions.length > 0 ? app.permissions.join(', ') : '',
    ),
    factRow(
      message('networkLabel'),
      Array.isArray(app.network) && app.network.length > 0 ? app.network.join(', ') : '',
    ),
  ].filter(Boolean);
  if (factItems.length > 0) {
    facts.append(...factItems);
    nodes.detailContent.append(detailSection(message('detailsTitle'), facts));
  }

  if (canonical) {
    nodes.detailContent.append(
      el('a', {
        class: 'detail-link',
        href: canonical,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: message('openWebPage'),
      }),
    );
  }
}

function currentDetailApp() {
  if (!state.detailId) return null;
  return (
    apps().find(
      (app) =>
        app &&
        app.id === state.detailId &&
        app.status === 'published' &&
        typeof app.webUrl === 'string' &&
        app.webUrl !== '',
    ) || null
  );
}

function render() {
  renderStatus();
  renderBanner();
  const detailApp = currentDetailApp();
  if (state.detailId && !detailApp) state.detailId = '';
  const showDetail = Boolean(detailApp);
  nodes.browse.hidden = showDetail;
  nodes.detail.hidden = !showDetail;
  if (showDetail) {
    renderDetail(detailApp);
  } else {
    renderCategories();
    renderFilters();
    renderRecent();
    renderApps();
    updateCategoryCounts();
  }
  nodes.refresh.disabled = state.refreshing;
  nodes.refresh.classList.toggle('busy', state.refreshing);
}

function openDetail(app) {
  state.detailId = app.id;
  render();
  window.scrollTo(0, 0);
  nodes.detailBack.focus();
}

function closeDetail() {
  if (!state.detailId) return;
  const appId = state.detailId;
  state.detailId = '';
  render();
  const trigger = Array.from(nodes.apps.querySelectorAll('.details-button')).find(
    (button) => button.dataset.appId === appId,
  );
  if (trigger) trigger.focus();
  else nodes.search.focus();
}

function recomputeUpdates() {
  state.updates = catalogUpdates(apps(), state.seen);
  updateActionBadge();
}

async function updateActionBadge() {
  const count = state.updates.count;
  const text = count > 0 ? (count > 9 ? '9+' : String(count)) : '';
  try {
    await chrome.action.setBadgeText({ text });
    if (count > 0) await chrome.action.setBadgeBackgroundColor({ color: '#2456d6' });
  } catch {
    // The toolbar badge is best-effort.
  }
}

async function ensureSeenBaseline() {
  if (state.seen !== null || !state.catalog) return;
  state.seen = versionsFromApps(apps());
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.seen]: state.seen });
  } catch {
    // Keep the in-memory baseline; badges still work for this session.
  }
}

async function markSeen(app) {
  if (!app || typeof app.id !== 'string' || !state.updates.statuses[app.id]) return false;
  state.seen = markAppSeen(state.seen || {}, app);
  recomputeUpdates();
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.seen]: state.seen });
  } catch {
    // Badges are best-effort; the app still opened.
  }
  return true;
}

function clearStatusBadge(appId) {
  for (const row of nodes.apps.querySelectorAll('.app-row')) {
    if (row.dataset.appId !== appId) continue;
    const badge = row.querySelector('.badge.new, .badge.updated');
    if (badge) badge.remove();
    break;
  }
  if (state.detailId === appId) {
    for (const badge of nodes.detailContent.querySelectorAll('.badge.new, .badge.updated')) badge.remove();
  }
}

async function openApp(app) {
  const name = localized(app.name, uiLocale) || app.slug || app.id;
  let existingTab = null;
  const patterns = appTabPatterns(app);
  if (patterns.length > 0 && chrome.tabs?.query) {
    try {
      const tabs = await chrome.tabs.query({ url: patterns });
      const candidates = tabs.filter((tab) => {
        if (!tab || typeof tab.id !== 'number' || typeof tab.url !== 'string') return false;
        return patterns.some((pattern) =>
          pattern.endsWith('*') ? tab.url.startsWith(pattern.slice(0, -1)) : tab.url === pattern,
        );
      });
      candidates.sort((first, second) => (second.lastAccessed || 0) - (first.lastAccessed || 0));
      existingTab = candidates[0] || null;
    } catch {
      existingTab = null;
    }
  }

  let switched = false;
  if (existingTab) {
    try {
      await chrome.tabs.update(existingTab.id, { active: true });
      if (typeof existingTab.windowId === 'number') {
        try {
          await chrome.windows.update(existingTab.windowId, { focused: true });
        } catch {
          // Focusing the window is best-effort; the tab is already active.
        }
      }
      switched = true;
    } catch {
      switched = false;
    }
  }

  if (!switched) {
    try {
      await chrome.tabs.create({ url: launchUrl(app) });
    } catch (error) {
      console.error('Could not open mini-app', error);
      nodes.live.textContent = message('openFailed');
      return;
    }
  }

  state.recent = mergeRecent(state.recent, app.id, MAX_RECENT);
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.recent]: state.recent });
  } catch {
    // The recent list is best-effort; the app still opened.
  }
  const cleared = await markSeen(app);
  if (cleared) clearStatusBadge(app.id);
  renderRecent();
  nodes.live.textContent = switched ? message('switchedTo', [name]) : message('opened', [name]);
}

async function refresh() {
  if (state.refreshing) return;
  state.refreshing = true;
  state.error = '';
  render();
  try {
    const response = await fetch(CATALOG_URL, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const envelope = await response.json();
    const result = await openCatalog(envelope);
    if (isNewerOrEqual(result, state.catalog)) {
      state.catalog = { payload: result.payload, verifiedBy: result.verifiedBy, fetchedAt: Date.now() };
      await chrome.storage.local.set({ [STORAGE_KEYS.catalog]: state.catalog });
      await ensureSeenBaseline();
      recomputeUpdates();
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
  } finally {
    state.refreshing = false;
    state.loading = false;
    render();
  }
}

function focusSearch() {
  nodes.search.focus();
  try {
    nodes.search.select();
  } catch {
    // Selecting existing text is best-effort.
  }
}

function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function onGlobalKeydown(event) {
  if (event.key === 'Escape' && state.detailId) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    closeDetail();
    return;
  }
  if (event.defaultPrevented || event.isComposing) return;
  if (state.detailId) return;
  if (isEditableTarget(event.target)) return;
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    focusSearch();
  } else if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    focusSearch();
  }
}

function toggleQuickFilter(key) {
  state[key] = !state[key];
  renderFilters();
  renderApps();
  updateCategoryCounts();
}

async function init() {
  applyStaticText();
  nodes.search.addEventListener('input', () => {
    state.query = nodes.search.value;
    renderApps();
    updateCategoryCounts();
  });
  nodes.search.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown') {
      const rows = visibleRows();
      if (rows.length > 0) {
        event.preventDefault();
        rows[0].focus();
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      const rows = visibleRows();
      if (rows.length > 0) {
        event.preventDefault();
        rows[rows.length - 1].focus();
      }
      return;
    }
    if (event.key === 'Enter') {
      if (state.query.trim() === '') return;
      const first = state.visible[0];
      if (first) {
        event.preventDefault();
        openApp(first);
      }
      return;
    }
    if (event.key === 'Escape' && nodes.search.value !== '') {
      nodes.search.value = '';
      state.query = '';
      renderApps();
      updateCategoryCounts();
    }
  });
  nodes.apps.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const target = event.target instanceof Element ? event.target.closest('.app-row') : null;
    if (!target) return;
    const rows = visibleRows();
    const index = rows.indexOf(target);
    if (index === -1) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      rows[Math.min(index + 1, rows.length - 1)].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      rows[Math.max(index - 1, 0)].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      rows[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      rows[rows.length - 1].focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      nodes.search.focus();
    }
  });
  nodes.refresh.addEventListener('click', () => refresh());
  nodes.filterOffline.addEventListener('click', () => toggleQuickFilter('offlineOnly'));
  nodes.filterNoData.addEventListener('click', () => toggleQuickFilter('noDataCollection'));
  nodes.clearFilters.addEventListener('click', () => {
    state.query = '';
    state.category = 'all';
    state.offlineOnly = false;
    state.noDataCollection = false;
    nodes.search.value = '';
    render();
    nodes.search.focus();
  });
  nodes.detailBack.addEventListener('click', () => closeDetail());
  document.addEventListener('keydown', onGlobalKeydown);

  let stored = {};
  try {
    stored = await chrome.storage.local.get({
      [STORAGE_KEYS.catalog]: null,
      [STORAGE_KEYS.recent]: [],
      [STORAGE_KEYS.seen]: null,
    });
  } catch (error) {
    console.warn('Could not read the saved catalog', error);
  }
  const saved = stored[STORAGE_KEYS.catalog];
  if (saved && typeof saved === 'object' && saved.payload) state.catalog = saved;
  const recent = stored[STORAGE_KEYS.recent];
  if (Array.isArray(recent)) state.recent = recent.filter((id) => typeof id === 'string');
  const storedSeen = stored[STORAGE_KEYS.seen];
  if (storedSeen && typeof storedSeen === 'object' && !Array.isArray(storedSeen)) state.seen = storedSeen;

  await ensureSeenBaseline();
  recomputeUpdates();
  render();
  nodes.search.focus();
  await refresh();
}

init();
