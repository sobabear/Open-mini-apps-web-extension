import {
  CATALOG_URL,
  DIRECTORY_URL,
  appIconUrl,
  categoryLabel,
  filterApps,
  isNewerOrEqual,
  launchUrl,
  localized,
  mergeRecent,
  openCatalog,
} from './catalog.js';

const STORAGE_KEYS = { catalog: 'catalog', recent: 'recent' };
const MAX_RECENT = 5;

const message = (key, substitutions) => chrome.i18n.getMessage(key, substitutions) || key;
const uiLocale = chrome.i18n.getUILanguage() || 'en';

const state = {
  catalog: null,
  recent: [],
  query: '',
  category: 'all',
  loading: true,
  refreshing: false,
  error: '',
};

const nodes = {
  title: document.getElementById('app-title'),
  status: document.getElementById('status'),
  refresh: document.getElementById('refresh'),
  search: document.getElementById('search'),
  categories: document.getElementById('categories'),
  banner: document.getElementById('banner'),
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
  live: document.getElementById('live'),
};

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

const apps = () => (Array.isArray(state.catalog?.payload?.apps) ? state.catalog.payload.apps : []);
const categories = () => (Array.isArray(state.catalog?.payload?.categories) ? state.catalog.payload.categories : []);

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
  nodes.recentTitle.textContent = message('recentlyOpened');
  nodes.emptyText.textContent = message('noResults');
  nodes.clearFilters.textContent = message('clearFilters');
  nodes.directoryLink.textContent = message('openDirectory');
  nodes.directoryLink.href = DIRECTORY_URL;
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
  const items = [{ id: 'all', label: message('allCategory') }, ...payloadCategories.filter(Boolean).map((item) => ({
    id: item.id,
    label: localized(item.name, uiLocale) || item.id,
  }))];
  nodes.categories.replaceChildren();
  for (const item of items) {
    const button = el('button', {
      type: 'button',
      class: 'chip',
      'aria-pressed': state.category === item.id ? 'true' : 'false',
      text: item.label,
    });
    button.addEventListener('click', () => {
      if (state.category === item.id) return;
      state.category = item.id;
      renderCategories();
      renderApps();
    });
    nodes.categories.append(button);
  }
  nodes.categories.hidden = items.length <= 1;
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

function appRow(app) {
  const name = localized(app.name, uiLocale) || app.slug || app.id;
  const subtitle = localized(app.subtitle, uiLocale);
  const description = localized(app.description, uiLocale);
  const row = el(
    'button',
    { type: 'button', class: 'app-row', title: description || name },
    appIcon(app, name),
    el(
      'span',
      { class: 'app-text' },
      el('span', { class: 'app-name', text: name }),
      subtitle ? el('span', { class: 'app-subtitle', text: subtitle }) : null,
    ),
    app.offline === 'full'
      ? el('span', { class: 'badge', text: message('offlineBadge'), title: message('offlineBadgeTitle') })
      : null,
  );
  row.addEventListener('click', () => openApp(app));
  return row;
}

function renderApps() {
  const payloadCategories = categories();
  const visible = filterApps(apps(), {
    query: state.query,
    category: state.category,
    locale: uiLocale,
    categories: payloadCategories,
  });
  nodes.resultsTitle.textContent =
    state.category === 'all'
      ? message('allApps')
      : categoryLabel(payloadCategories, state.category, uiLocale) || message('allApps');
  nodes.resultsCount.textContent = message('appCount', [String(visible.length)]);
  nodes.apps.replaceChildren();
  for (const app of visible) nodes.apps.append(appRow(app));
  const hasFilters = state.query !== '' || state.category !== 'all';
  nodes.empty.hidden = !state.catalog || visible.length > 0;
  nodes.clearFilters.hidden = !hasFilters;
}

function render() {
  renderStatus();
  renderBanner();
  renderCategories();
  renderRecent();
  renderApps();
  nodes.refresh.disabled = state.refreshing;
  nodes.refresh.classList.toggle('busy', state.refreshing);
}

async function openApp(app) {
  const name = localized(app.name, uiLocale) || app.slug || app.id;
  try {
    await chrome.tabs.create({ url: launchUrl(app) });
  } catch (error) {
    console.error('Could not open mini-app', error);
    nodes.live.textContent = message('openFailed');
    return;
  }
  state.recent = mergeRecent(state.recent, app.id, MAX_RECENT);
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.recent]: state.recent });
  } catch {
    // The recent list is best-effort; the app still opened.
  }
  renderRecent();
  nodes.live.textContent = message('opened', [name]);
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
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
  } finally {
    state.refreshing = false;
    state.loading = false;
    render();
  }
}

async function init() {
  applyStaticText();
  nodes.search.addEventListener('input', () => {
    state.query = nodes.search.value;
    renderApps();
  });
  nodes.search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && nodes.search.value !== '') {
      nodes.search.value = '';
      state.query = '';
      renderApps();
    }
  });
  nodes.refresh.addEventListener('click', () => refresh());
  nodes.clearFilters.addEventListener('click', () => {
    state.query = '';
    state.category = 'all';
    nodes.search.value = '';
    render();
    nodes.search.focus();
  });

  let stored = {};
  try {
    stored = await chrome.storage.local.get({ [STORAGE_KEYS.catalog]: null, [STORAGE_KEYS.recent]: [] });
  } catch (error) {
    console.warn('Could not read the saved catalog', error);
  }
  const saved = stored[STORAGE_KEYS.catalog];
  if (saved && typeof saved === 'object' && saved.payload) state.catalog = saved;
  const recent = stored[STORAGE_KEYS.recent];
  if (Array.isArray(recent)) state.recent = recent.filter((id) => typeof id === 'string');

  render();
  await refresh();
}

init();
