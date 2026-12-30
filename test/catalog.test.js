import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CATALOG_URL,
  CatalogError,
  DIRECTORY_URL,
  ENVELOPE_FORMAT,
  SIGNING_CONTEXT,
  TRUSTED_KEYS,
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
  validateCatalogPayload,
  verifyEnvelope,
  versionsFromApps,
} from '../src/catalog.js';

function base64(buffer) {
  return Buffer.from(buffer).toString('base64');
}

function makeSigner(keyId = 'test-key') {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.from(jwk.x, 'base64url');
  return {
    keyId,
    privateKey,
    trusted: { keyId, algorithm: 'ed25519', publicKey: raw.toString('base64') },
  };
}

function signEnvelope(payload, signers) {
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const message = Buffer.concat([Buffer.from(SIGNING_CONTEXT, 'utf8'), payloadBytes]);
  return {
    format: ENVELOPE_FORMAT,
    payload: payloadBytes.toString('base64'),
    signatures: signers.map((signer) => ({
      keyId: signer.keyId,
      algorithm: 'ed25519',
      value: sign(null, message, signer.privateKey).toString('base64'),
    })),
  };
}

function samplePayload(overrides = {}) {
  return {
    schemaVersion: 1,
    sequence: 7,
    generatedAt: '2026-12-28T00:00:00.000Z',
    categories: [
      { id: 'utilities', name: { en: 'Utilities', ko: '유틸리티' } },
      { id: 'developer', name: { en: 'Developer', ko: '개발자' } },
    ],
    apps: [
      {
        id: 'com.sobabear.units',
        slug: 'units',
        version: '1.1.2',
        name: { en: 'Units', ko: '단위 변환' },
        subtitle: { en: 'Length and weight', ko: '길이와 무게' },
        description: { en: 'Convert units offline', ko: '단위를 오프라인으로 변환' },
        category: 'utilities',
        tags: ['convert', '단위'],
        icon: { symbol: 'ruler', tint: '#0F8A7A', url: 'apps/com.sobabear.units/1.1.2/web/icon.svg' },
        status: 'published',
        offline: 'full',
        webUrl: 'apps/com.sobabear.units/1.1.2/web/index.html',
      },
      {
        id: 'com.sobabear.devtools',
        slug: 'devtools',
        version: '1.0.2',
        name: { en: 'Dev Tools', ko: '개발자 도구' },
        subtitle: { en: 'JSON, Base64 and hashes', ko: 'JSON, Base64, 해시' },
        description: { en: 'Everyday developer utilities', ko: '개발자를 위한 유틸리티' },
        category: 'developer',
        tags: ['json', 'hash'],
        icon: { symbol: 'hammer', tint: '#2456d6', url: 'apps/com.sobabear.devtools/1.0.2/web/icon.svg' },
        status: 'published',
        offline: 'partial',
        webUrl: 'apps/com.sobabear.devtools/1.0.2/web/index.html',
      },
      {
        id: 'com.sobabear.hidden',
        slug: 'hidden',
        version: '1.0.0',
        name: { en: 'Hidden' },
        subtitle: { en: 'Deprecated app' },
        description: { en: 'Hidden from new installs' },
        category: 'utilities',
        tags: [],
        icon: { symbol: 'lock', tint: '#000000' },
        status: 'deprecated',
        offline: 'full',
        webUrl: 'apps/com.sobabear.hidden/1.0.0/web/index.html',
      },
      {
        id: 'com.sobabear.noremote',
        slug: 'noremote',
        version: '1.0.0',
        name: { en: 'No Web Copy' },
        subtitle: { en: 'Missing webUrl' },
        description: { en: 'Not offered to browsers' },
        category: 'utilities',
        tags: [],
        icon: { symbol: 'lock', tint: '#000000' },
        status: 'published',
        offline: 'none',
      },
    ],
    revocations: [],
    revokedKeys: [],
    support: { email: 'support@sobabear.com' },
    ...overrides,
  };
}

test('pinned keys match the publisher contract', () => {
  assert.deepEqual(
    TRUSTED_KEYS.map((key) => key.keyId),
    ['sobabear-2026-a', 'sobabear-2026-backup'],
  );
  for (const key of TRUSTED_KEYS) {
    assert.equal(Buffer.from(key.publicKey, 'base64').length, 32);
    assert.equal(key.algorithm, 'ed25519');
  }
  assert.equal(CATALOG_URL, 'https://sobabear.com/mini-apps/v1/catalog.json');
  assert.equal(DIRECTORY_URL, 'https://sobabear.com/mini-apps/');
});

test('verifies a signed envelope and returns the parsed payload', async () => {
  const signer = makeSigner('test-key');
  const payload = samplePayload();
  const envelope = signEnvelope(payload, [signer]);

  const result = await openCatalog(envelope, { trustedKeys: [signer.trusted] });
  assert.equal(result.payload.sequence, 7);
  assert.equal(result.payload.apps.length, 4);
  assert.deepEqual(result.verifiedBy, ['test-key']);
});

test('accepts an envelope signed by any one trusted key', async () => {
  const primary = makeSigner('primary');
  const backup = makeSigner('backup');
  const envelope = signEnvelope(samplePayload(), [primary, backup]);

  const result = await verifyEnvelope(envelope, { trustedKeys: [backup.trusted] });
  assert.deepEqual(result.verifiedBy, ['backup']);
});

test('rejects a tampered payload', async () => {
  const signer = makeSigner('test-key');
  const envelope = signEnvelope(samplePayload(), [signer]);
  const payload = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
  payload.apps[0].webUrl = 'https://evil.example/app';
  envelope.payload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');

  await assert.rejects(openCatalog(envelope, { trustedKeys: [signer.trusted] }), CatalogError);
});

test('rejects signatures from unknown keys', async () => {
  const signer = makeSigner('unknown-key');
  const envelope = signEnvelope(samplePayload(), [signer]);
  const other = makeSigner('trusted-key');

  await assert.rejects(openCatalog(envelope, { trustedKeys: [other.trusted] }), /does not verify/);
});

test('rejects a signature whose key the payload revokes', async () => {
  const signer = makeSigner('test-key');
  const payload = samplePayload({ revokedKeys: ['test-key'] });
  const envelope = signEnvelope(payload, [signer]);

  await assert.rejects(openCatalog(envelope, { trustedKeys: [signer.trusted] }), /does not verify/);
});

test('rejects malformed envelopes and payloads', async () => {
  await assert.rejects(verifyEnvelope(null), /Not a signed/);
  await assert.rejects(verifyEnvelope({ format: 'other', payload: '', signatures: [] }), /Not a signed/);
  await assert.rejects(
    verifyEnvelope({ format: ENVELOPE_FORMAT, payload: 'not base64!', signatures: [] }, { trustedKeys: [] }),
    /Invalid base64/,
  );
  assert.throws(() => validateCatalogPayload(null), /not an object/);
  assert.throws(() => validateCatalogPayload({ schemaVersion: 2, sequence: 1, apps: [] }), /schema version/);
  assert.throws(() => validateCatalogPayload({ schemaVersion: 1, sequence: 0, apps: [] }), /sequence/);
  assert.throws(() => validateCatalogPayload({ schemaVersion: 1, sequence: 1, apps: null }), /apps/);
  assert.throws(
    () => validateCatalogPayload({ schemaVersion: 1, sequence: 1, apps: [], categories: 'nope' }),
    /categories/,
  );
});

test('localized picks exact, language, English, then the first value', () => {
  const text = { en: 'Units', ko: '단위 변환', 'zh-Hant': '單位換算' };
  assert.equal(localized(text, 'ko-KR'), '단위 변환');
  assert.equal(localized(text, 'ko'), '단위 변환');
  assert.equal(localized(text, 'en-US'), 'Units');
  assert.equal(localized(text, 'fr-FR'), 'Units');
  assert.equal(localized({ ja: 'ユニット', en: 'Units' }, 'ja-JP'), 'ユニット');
  assert.equal(localized({ ja: 'ユニット' }, 'fr-FR'), 'ユニット');
  assert.equal(localized({}, 'en'), '');
  assert.equal(localized(null, 'en'), '');
  assert.equal(localized('plain', 'en'), 'plain');
});

test('categoryLabel falls back to the category id', () => {
  const categories = samplePayload().categories;
  assert.equal(categoryLabel(categories, 'utilities', 'ko-KR'), '유틸리티');
  assert.equal(categoryLabel(categories, 'missing', 'en'), 'missing');
  assert.equal(categoryLabel(undefined, 'utilities', 'en'), 'utilities');
});

test('filterApps shows published apps with a browser copy and searches all languages', () => {
  const payload = samplePayload();
  const all = filterApps(payload.apps, { categories: payload.categories, locale: 'en' });
  assert.deepEqual(all.map((app) => app.slug), ['units', 'devtools']);

  const korean = filterApps(payload.apps, { query: '단위', categories: payload.categories, locale: 'ko-KR' });
  assert.deepEqual(korean.map((app) => app.slug), ['units']);

  const english = filterApps(payload.apps, { query: 'json', categories: payload.categories, locale: 'en' });
  assert.deepEqual(english.map((app) => app.slug), ['devtools']);

  const multiToken = filterApps(payload.apps, { query: 'dev tools hash', categories: payload.categories, locale: 'en' });
  assert.deepEqual(multiToken.map((app) => app.slug), ['devtools']);

  const noMatch = filterApps(payload.apps, { query: 'zzzz', categories: payload.categories, locale: 'en' });
  assert.deepEqual(noMatch, []);
});

test('filterApps filters by category', () => {
  const payload = samplePayload();
  const utilities = filterApps(payload.apps, { category: 'utilities', categories: payload.categories, locale: 'en' });
  assert.deepEqual(utilities.map((app) => app.slug), ['units']);
  const developer = filterApps(payload.apps, { category: 'developer', categories: payload.categories, locale: 'en' });
  assert.deepEqual(developer.map((app) => app.slug), ['devtools']);
  assert.deepEqual(filterApps(null), []);
});

test('filterApps applies the offline and no-data-collection quick filters', () => {
  const payload = samplePayload();
  const apps = payload.apps.map((app) => {
    if (app.id === 'com.sobabear.units') return { ...app, privacy: { collectsData: false } };
    if (app.id === 'com.sobabear.devtools') return { ...app, privacy: { collectsData: true } };
    return app;
  });
  const offline = filterApps(apps, { categories: payload.categories, offlineOnly: true });
  assert.deepEqual(offline.map((app) => app.slug), ['units']);
  const clean = filterApps(apps, { categories: payload.categories, noDataCollection: true });
  assert.deepEqual(clean.map((app) => app.slug), ['units']);
  const both = filterApps(apps, { categories: payload.categories, offlineOnly: true, noDataCollection: true });
  assert.deepEqual(both.map((app) => app.slug), ['units']);
  assert.deepEqual(filterApps(apps, { categories: payload.categories, noDataCollection: false }).map((app) => app.slug), [
    'units',
    'devtools',
  ]);
});

test('filterApps ranks name matches above description matches', () => {
  const base = samplePayload().apps[1];
  const nameMatch = {
    ...base,
    id: 'name-match',
    slug: 'name-match',
    name: { en: 'JSON Viewer' },
    description: { en: 'A small helper' },
    tags: [],
  };
  const descriptionMatch = {
    ...base,
    id: 'description-match',
    slug: 'description-match',
    name: { en: 'Text Helper' },
    description: { en: 'Formats JSON quickly' },
    tags: [],
  };
  const result = filterApps([descriptionMatch, nameMatch], { query: 'json', categories: [] });
  assert.deepEqual(result.map((app) => app.slug), ['name-match', 'description-match']);
});

test('categoryCounts counts visible apps per category for the current query', () => {
  const payload = samplePayload();
  assert.deepEqual(categoryCounts(payload.apps, { categories: payload.categories }), {
    all: 2,
    utilities: 1,
    developer: 1,
  });
  assert.deepEqual(categoryCounts(payload.apps, { categories: payload.categories, query: 'json' }), {
    all: 1,
    utilities: 0,
    developer: 1,
  });
  assert.deepEqual(categoryCounts(null), { all: 0 });
});

test('launch and icon URLs resolve against sobabear.com', () => {
  const [app] = samplePayload().apps;
  assert.equal(launchUrl(app), 'https://sobabear.com/mini-apps/units/launch');
  assert.equal(launchUrl(app, 'https://staging.example/'), 'https://staging.example/mini-apps/units/launch');
  assert.equal(launchUrl({ slug: 'a b' }), 'https://sobabear.com/mini-apps/a%20b/launch');
  assert.equal(
    appIconUrl(app),
    'https://sobabear.com/mini-apps/v1/apps/com.sobabear.units/1.1.2/web/icon.svg',
  );
  assert.equal(appIconUrl({ icon: { url: 'https://cdn.example/icon.png' } }), 'https://cdn.example/icon.png');
  assert.equal(appIconUrl({}), '');
  assert.equal(appIconUrl({ icon: { url: 'javascript:alert(1)' } }), '');
  assert.equal(appIconUrl({ icon: { url: 'http://sobabear.com/icon.svg' } }), '');
  assert.equal(appIconUrl({ icon: { url: 'http://[' } }), '');
});

test('screenshot, canonical and tab patterns stay https-only and scoped to sobabear', () => {
  const [app] = samplePayload().apps;
  assert.deepEqual(
    appScreenshotUrls({
      ...app,
      screenshots: ['apps/x/1.webp', 'https://cdn.example/2.webp', 'http://sobabear.com/3.webp', 'javascript:alert(1)', 7, ''],
    }),
    ['https://sobabear.com/mini-apps/v1/apps/x/1.webp', 'https://cdn.example/2.webp'],
  );
  assert.deepEqual(appScreenshotUrls({}), []);
  assert.equal(httpsUrl('https://sobabear.com/mini-apps/units'), 'https://sobabear.com/mini-apps/units');
  assert.equal(httpsUrl('http://sobabear.com/mini-apps/units'), '');
  assert.equal(httpsUrl('javascript:alert(1)'), '');
  assert.equal(httpsUrl('not a url'), '');
  assert.deepEqual(appTabPatterns(app), [
    'https://sobabear.com/mini-apps/units/launch',
    'https://sobabear.com/mini-apps/v1/apps/com.sobabear.units/1.1.2/web/*',
  ]);
  assert.deepEqual(appTabPatterns({ slug: 'a b' }), ['https://sobabear.com/mini-apps/a%20b/launch']);
  assert.deepEqual(appTabPatterns({}), []);
});

test('catalogUpdates flags new and updated apps once a baseline exists', () => {
  const payload = samplePayload();
  const baseline = versionsFromApps(payload.apps);
  assert.deepEqual(baseline, { 'com.sobabear.units': '1.1.2', 'com.sobabear.devtools': '1.0.2' });
  assert.deepEqual(catalogUpdates(payload.apps, null), { statuses: {}, count: 0 });
  assert.deepEqual(catalogUpdates(payload.apps, baseline), { statuses: {}, count: 0 });

  const nextApps = payload.apps.map((app) =>
    app.id === 'com.sobabear.devtools' ? { ...app, version: '1.1.0' } : app,
  );
  nextApps.push({ ...payload.apps[0], id: 'com.sobabear.fresh', slug: 'fresh', version: '0.1.0' });
  const updates = catalogUpdates(nextApps, baseline);
  assert.deepEqual(updates, {
    statuses: { 'com.sobabear.devtools': 'updated', 'com.sobabear.fresh': 'new' },
    count: 2,
  });

  const seen = markAppSeen(baseline, nextApps[1]);
  assert.deepEqual(seen, { 'com.sobabear.units': '1.1.2', 'com.sobabear.devtools': '1.1.0' });
  assert.deepEqual(baseline, { 'com.sobabear.units': '1.1.2', 'com.sobabear.devtools': '1.0.2' });
  assert.equal(catalogUpdates(nextApps, seen).count, 1);
  assert.equal(catalogUpdates(nextApps, seen).statuses['com.sobabear.fresh'], 'new');
  assert.deepEqual(markAppSeen(null, { id: 'x', version: '2' }), { x: '2' });
});

test('mergeRecent dedupes, orders and caps', () => {
  assert.deepEqual(mergeRecent([], 'a'), ['a']);
  assert.deepEqual(mergeRecent(['a', 'b', 'c'], 'b', 3), ['b', 'a', 'c']);
  assert.deepEqual(mergeRecent(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
  assert.deepEqual(mergeRecent(['a', 5, null, 'b'], 'c', 2), ['c', 'a']);
  assert.deepEqual(mergeRecent(null, 'x'), ['x']);
  assert.deepEqual(mergeRecent(['a'], ''), ['a']);
});

test('isNewerOrEqual guards against catalog rollback', () => {
  const cached = { payload: { sequence: 10 } };
  assert.equal(isNewerOrEqual({ payload: { sequence: 11 } }, cached), true);
  assert.equal(isNewerOrEqual({ payload: { sequence: 10 } }, cached), true);
  assert.equal(isNewerOrEqual({ payload: { sequence: 9 } }, cached), false);
  assert.equal(isNewerOrEqual({ payload: { sequence: 1 } }, null), true);
  assert.equal(isNewerOrEqual({}, { payload: { sequence: 2 } }), false);
});
