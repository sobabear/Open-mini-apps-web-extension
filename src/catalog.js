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

/**
 * Filters published apps that have a browser copy.
 * `query` splits on whitespace; every token must match name, subtitle,
 * description, tags, category or slug in any catalog language.
 */
export function filterApps(apps, { query = '', category = 'all', locale = 'en', categories = [] } = {}) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (Array.isArray(apps) ? apps : []).filter((app) => {
    if (!app || app.status !== 'published' || typeof app.webUrl !== 'string' || app.webUrl === '') return false;
    if (category !== 'all' && app.category !== category) return false;
    if (tokens.length === 0) return true;
    const haystack = searchableText(app, categories, locale);
    return tokens.every((token) => haystack.includes(token));
  });
}

/** The launch URL opens the current browser copy of a mini-app on sobabear.com. */
export function launchUrl(app, origin = SITE_ORIGIN) {
  const base = String(origin || SITE_ORIGIN).replace(/\/+$/, '');
  return `${base}/mini-apps/${encodeURIComponent(app.slug)}/launch`;
}

/**
 * Resolves the listing's relative icon URL against the catalog URL.
 * Only https URLs are accepted, so a malformed listing cannot inject another
 * scheme into the panel's image source.
 */
export function appIconUrl(app, catalogUrl = CATALOG_URL) {
  const url = app?.icon?.url;
  if (typeof url !== 'string' || url === '') return '';
  try {
    const resolved = new URL(url, catalogUrl);
    return resolved.protocol === 'https:' ? resolved.href : '';
  } catch {
    return '';
  }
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
