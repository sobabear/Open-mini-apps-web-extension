/**
 * Pure catalog helpers for the Open Mini Apps Chrome extension.
 *
 * Nothing in this file touches `chrome.*` or the DOM, so every function can
 * run in the side panel, the service worker and Node's test runner.
 *
 * The catalog is a signed envelope from the Open Mini Apps publisher:
 *   { format, payload: base64(json), signatures: [{ keyId, algorithm, value }] }
 * Each signature is Ed25519 over SIGNING_CONTEXT followed by the exact payload
 * bytes. The public keys below are pinned copies of
 * Open-Mini-Apps/contract/trusted-keys.json.
 */

export const CATALOG_URL = 'https://sobabear.com/mini-apps/v1/catalog.json';
export const SITE_ORIGIN = 'https://sobabear.com';
export const DIRECTORY_URL = `${SITE_ORIGIN}/mini-apps/`;
export const ENVELOPE_FORMAT = 'snapnote-miniapp-catalog';
export const SIGNING_CONTEXT = 'snapnote-miniapp-catalog/v1\n';

export const TRUSTED_KEYS = Object.freeze([
  Object.freeze({
    keyId: 'sobabear-2026-a',
    algorithm: 'ed25519',
    publicKey: 'hEg9G+asDyfo03N8VpEt19piAtUv0Ru5pfaoInh019M=',
  }),
  Object.freeze({
    keyId: 'sobabear-2026-backup',
    algorithm: 'ed25519',
    publicKey: 'ZApWBQM5pB0qfDxttkbDOxSwu7/3wUFXNwepUtl2ze8=',
  }),
]);

export class CatalogError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CatalogError';
  }
}

function base64ToBytes(value) {
  if (typeof value !== 'string') throw new CatalogError('Expected base64 text');
  let binary;
  try {
    binary = atob(value);
  } catch {
    throw new CatalogError('Invalid base64');
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function concatBytes(first, second) {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first, 0);
  joined.set(second, first.length);
  return joined;
}

/**
 * Verifies an envelope against the pinned keys and returns its payload.
 * At least one signature must come from a trusted key that the payload itself
 * does not revoke. The payload is parsed from the exact bytes that were signed.
 *
 * @param {object} envelope
 * @param {{ trustedKeys?: Array<{keyId: string, publicKey: string}>, subtle?: SubtleCrypto }} [options]
 */
export async function verifyEnvelope(envelope, { trustedKeys = TRUSTED_KEYS, subtle } = {}) {
  const api = subtle || globalThis.crypto?.subtle;
  if (!api) throw new CatalogError('Web Crypto is not available');
  if (
    !envelope ||
    envelope.format !== ENVELOPE_FORMAT ||
    typeof envelope.payload !== 'string' ||
    !Array.isArray(envelope.signatures)
  ) {
    throw new CatalogError('Not a signed mini-app catalog');
  }

  const payloadBytes = base64ToBytes(envelope.payload);
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    throw new CatalogError('Catalog payload is not JSON');
  }

  const revoked = new Set(Array.isArray(payload?.revokedKeys) ? payload.revokedKeys : []);
  const message = concatBytes(new TextEncoder().encode(SIGNING_CONTEXT), payloadBytes);
  const verifiedBy = [];

  for (const signature of envelope.signatures) {
    if (!signature || signature.algorithm !== 'ed25519' || revoked.has(signature.keyId)) continue;
    const trusted = trustedKeys.find((key) => key.keyId === signature.keyId);
    if (!trusted) continue;
    try {
      const key = await api.importKey('raw', base64ToBytes(trusted.publicKey), { name: 'Ed25519' }, false, ['verify']);
      const ok = await api.verify('Ed25519', key, base64ToBytes(signature.value || ''), message);
      if (ok) verifiedBy.push(signature.keyId);
    } catch {
      // Try the next signature.
    }
  }

  if (verifiedBy.length === 0) throw new CatalogError('Catalog signature does not verify with any trusted key');
  return { payload, payloadBytes, verifiedBy };
}

/** Checks the minimum shape the side panel relies on. */
export function validateCatalogPayload(payload) {
  if (!payload || typeof payload !== 'object') throw new CatalogError('Catalog payload is not an object');
  if (payload.schemaVersion !== 1) throw new CatalogError('Unsupported catalog schema version');
  if (!Number.isInteger(payload.sequence) || payload.sequence < 1) throw new CatalogError('Catalog sequence is missing');
  if (!Array.isArray(payload.apps)) throw new CatalogError('Catalog apps are missing');
  if (payload.categories !== undefined && !Array.isArray(payload.categories)) throw new CatalogError('Catalog categories are invalid');
  return payload;
}

/** Verifies and validates an envelope in one step. */
export async function openCatalog(envelope, options) {
  const result = await verifyEnvelope(envelope, options);
  validateCatalogPayload(result.payload);
  return result;
}

/**
 * Picks the closest localized string: exact tag, then language, then English,
 * then the first value. Catalog fields are `{ en, ko, ... }` objects.
 */
export function localized(value, locale = 'en') {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const keys = Object.keys(value).filter((key) => typeof value[key] === 'string' && value[key].trim() !== '');
  if (keys.length === 0) return '';
  const wanted = String(locale || 'en').toLowerCase();
  const language = wanted.split(/[-_]/)[0];
  const match =
    keys.find((key) => key.toLowerCase() === wanted) ||
    keys.find((key) => key.toLowerCase().split('-')[0] === language) ||
    keys.find((key) => key.toLowerCase() === 'en') ||
    keys[0];
  return value[match];
}

/** The display name of a category id, localized when the catalog knows it. */
export function categoryLabel(categories, categoryId, locale = 'en') {
  const category = Array.isArray(categories) ? categories.find((item) => item && item.id === categoryId) : null;
  if (!category) return categoryId || '';
  return localized(category.name, locale) || categoryId;
}

function searchableText(app, categories, locale) {
  const values = [];
  for (const field of [app.name, app.subtitle, app.description]) {
    if (field && typeof field === 'object') values.push(...Object.values(field).filter((text) => typeof text === 'string'));
    else if (typeof field === 'string') values.push(field);
  }
  if (Array.isArray(app.tags)) values.push(...app.tags.filter((tag) => typeof tag === 'string'));
  values.push(app.category || '', categoryLabel(categories, app.category, locale), app.slug || '');
  return values.join('\n').toLowerCase();
}

function isLaunchable(app) {
  return Boolean(app && app.status === 'published' && typeof app.webUrl === 'string' && app.webUrl !== '');
}

function lowerFieldText(value) {
  if (typeof value === 'string') return value.toLowerCase();
  if (value && typeof value === 'object') {
    return Object.values(value)
      .filter((item) => typeof item === 'string')
      .join('\n')
      .toLowerCase();
  }
  return '';
}

/** Rough relevance score that favours name matches over hits buried in prose. */
function relevanceScore(app, tokens, categories, locale) {
  const name = lowerFieldText(app.name);
  const subtitle = lowerFieldText(app.subtitle);
  const description = lowerFieldText(app.description);
  const tags = Array.isArray(app.tags)
    ? app.tags.filter((tag) => typeof tag === 'string').join('\n').toLowerCase()
    : '';
  const meta = `${app.category || ''}\n${categoryLabel(categories, app.category, locale)}\n${app.slug || ''}`.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (name.startsWith(token)) score += 8;
    else if (name.includes(token)) score += 6;
    if (tags.includes(token)) score += 3;
    if (subtitle.includes(token)) score += 2;
    if (meta.includes(token)) score += 1;
    if (description.includes(token)) score += 1;
  }
  return score;
}

/**
 * Filters published apps that have a browser copy.
 * `query` splits on whitespace; every token must match name, subtitle,
 * description, tags, category or slug in any catalog language.
 * With a query, results are ordered by relevance while keeping catalog order
 * for ties. `offlineOnly` and `noDataCollection` are optional quick filters.
 */
export function filterApps(
  apps,
  {
    query = '',
    category = 'all',
    locale = 'en',
    categories = [],
    offlineOnly = false,
    noDataCollection = false,
  } = {},
) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matched = (Array.isArray(apps) ? apps : []).filter((app) => {
    if (!isLaunchable(app)) return false;
    if (category !== 'all' && app.category !== category) return false;
    if (offlineOnly && app.offline !== 'full') return false;
    if (noDataCollection && app.privacy?.collectsData !== false) return false;
    if (tokens.length === 0) return true;
    const haystack = searchableText(app, categories, locale);
    return tokens.every((token) => haystack.includes(token));
  });
  if (tokens.length === 0) return matched;
  return matched
    .map((app, index) => ({ app, index, score: relevanceScore(app, tokens, categories, locale) }))
    .sort((first, second) => second.score - first.score || first.index - second.index)
    .map((entry) => entry.app);
}

/** Counts launchable apps per category for the current search and quick filters. */
export function categoryCounts(apps, options = {}) {
  const list = Array.isArray(apps) ? apps : [];
  const payloadCategories = Array.isArray(options.categories) ? options.categories : [];
  const counts = { all: filterApps(list, { ...options, category: 'all' }).length };
  for (const category of payloadCategories) {
    if (!category || typeof category.id !== 'string' || category.id === '') continue;
    counts[category.id] = filterApps(list, { ...options, category: category.id }).length;
  }
  return counts;
}

/** The launch URL opens the current browser copy of a mini-app on sobabear.com. */
export function launchUrl(app, origin = SITE_ORIGIN) {
  const base = String(origin || SITE_ORIGIN).replace(/\/+$/, '');
  return `${base}/mini-apps/${encodeURIComponent(app.slug)}/launch`;
}

/**
 * Match patterns for tabs that already show this mini-app's browser copy:
 * the launch URL and the versioned web directory the launch URL redirects to.
 */
export function appTabPatterns(app) {
  const patterns = [];
  const slug = typeof app?.slug === 'string' ? app.slug : '';
  const id = typeof app?.id === 'string' ? app.id : '';
  const version = typeof app?.version === 'string' ? app.version : '';
  if (slug) patterns.push(`${SITE_ORIGIN}/mini-apps/${encodeURIComponent(slug)}/launch`);
  if (id && version) {
    patterns.push(`${SITE_ORIGIN}/mini-apps/v1/apps/${encodeURIComponent(id)}/${encodeURIComponent(version)}/web/*`);
  }
  return patterns;
}

/**
 * Resolves a catalog asset path against the catalog URL.
 * Only https URLs are accepted, so a malformed listing cannot inject another
 * scheme into the panel's image sources.
 */
export function catalogAssetUrl(value, catalogUrl = CATALOG_URL) {
  if (typeof value !== 'string' || value === '') return '';
  try {
    const resolved = new URL(value, catalogUrl);
    return resolved.protocol === 'https:' ? resolved.href : '';
  } catch {
    return '';
  }
}

/** Resolves the listing's relative icon URL against the catalog URL. */
export function appIconUrl(app, catalogUrl = CATALOG_URL) {
  return catalogAssetUrl(app?.icon?.url, catalogUrl);
}

/** Resolves every https-only screenshot URL for an app. */
export function appScreenshotUrls(app, catalogUrl = CATALOG_URL) {
  const shots = Array.isArray(app?.screenshots) ? app.screenshots : [];
  return shots.map((shot) => catalogAssetUrl(shot, catalogUrl)).filter(Boolean);
}

/** Accepts only absolute https URLs, e.g. a listing's canonical page. */
export function httpsUrl(value) {
  if (typeof value !== 'string' || value === '') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/** Snapshot of app versions that the launcher treats as already seen. */
export function versionsFromApps(apps) {
  const versions = {};
  for (const app of Array.isArray(apps) ? apps : []) {
    if (!isLaunchable(app) || typeof app.id !== 'string' || app.id === '') continue;
    versions[app.id] = typeof app.version === 'string' ? app.version : '';
  }
  return versions;
}

/**
 * Finds apps that are new or whose version changed since the user last opened
 * them. A null seen map means no baseline exists yet, so nothing is flagged on
 * first run or after an upgrade from a version without the baseline.
 */
export function catalogUpdates(apps, seen) {
  const statuses = {};
  if (!seen || typeof seen !== 'object' || Array.isArray(seen)) return { statuses, count: 0 };
  let count = 0;
  for (const app of Array.isArray(apps) ? apps : []) {
    if (!isLaunchable(app) || typeof app.id !== 'string' || app.id === '') continue;
    const version = typeof app.version === 'string' ? app.version : '';
    if (!Object.prototype.hasOwnProperty.call(seen, app.id)) {
      statuses[app.id] = 'new';
      count += 1;
    } else if (seen[app.id] !== version) {
      statuses[app.id] = 'updated';
      count += 1;
    }
  }
  return { statuses, count };
}

/** Returns a copy of the seen map with this app's current version recorded. */
export function markAppSeen(seen, app) {
  const current = seen && typeof seen === 'object' && !Array.isArray(seen) ? seen : {};
  if (!app || typeof app.id !== 'string' || app.id === '') return { ...current };
  return { ...current, [app.id]: typeof app.version === 'string' ? app.version : '' };
}

/** Moves an app id to the front of the recent list, removing duplicates. */
export function mergeRecent(recent, id, limit = 6) {
  if (typeof id !== 'string' || id === '') return (Array.isArray(recent) ? recent : []).slice(0, limit);
  const current = Array.isArray(recent) ? recent.filter((item) => typeof item === 'string' && item !== id) : [];
  return [id, ...current].slice(0, limit);
}

/**
 * Rollback guard: never replace a cached catalog with one that has a lower
 * sequence number. Equal sequences are accepted so a fixed catalog with the
 * same sequence (not expected, but harmless for a launcher) still updates.
 */
export function isNewerOrEqual(incoming, cached) {
  if (!cached || !cached.payload) return true;
  const incomingSequence = Number(incoming?.payload?.sequence) || 0;
  const cachedSequence = Number(cached.payload.sequence) || 0;
  return incomingSequence >= cachedSequence;
}
