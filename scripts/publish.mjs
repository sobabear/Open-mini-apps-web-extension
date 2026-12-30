#!/usr/bin/env node
/**
 * Builds the release ZIP and uploads/publishes it through the Chrome Web Store API v2.
 *
 * One-time setup (see README / store/SUBMISSION.md):
 *   1. Upload the first version in the Developer Dashboard and fill the store listing and
 *      privacy tabs. The API cannot create new items.
 *   2. Register the service account email in Dashboard -> Account and note the Publisher ID
 *      and Extension ID.
 *   3. Put publisherId, extensionId and serviceAccount in
 *      ~/.config/chrome-webstore/config.json (or set CWS_PUBLISHER_ID, CWS_EXTENSION_ID and
 *      CWS_SERVICE_ACCOUNT). CWS_ACCESS_TOKEN overrides gcloud impersonation when set.
 *
 * Usage:
 *   npm run publish                 # build, upload and submit for review
 *   npm run publish -- --no-publish # build and upload only
 *   npm run publish -- --status     # print the current item status
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const API_BASE = 'https://chromewebstore.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const args = new Set(process.argv.slice(2));

if (args.has('--help') || args.has('-h')) {
  console.log('Usage: npm run publish -- [--no-publish] [--status]');
  process.exit(0);
}

function loadConfig() {
  const configPath =
    process.env.CWS_CONFIG || path.join(os.homedir(), '.config', 'chrome-webstore', 'config.json');
  let file = {};
  if (fs.existsSync(configPath)) {
    try {
      file = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (error) {
      throw new Error(`Could not read ${configPath}: ${error.message}`);
    }
  }
  return {
    configPath,
    publisherId: String(process.env.CWS_PUBLISHER_ID || file.publisherId || '').trim(),
    extensionId: String(process.env.CWS_EXTENSION_ID || file.extensionId || '').trim(),
    serviceAccount: String(process.env.CWS_SERVICE_ACCOUNT || file.serviceAccount || '').trim(),
  };
}

function missingConfig(config) {
  const missing = [];
  if (!config.publisherId) missing.push('publisherId');
  if (!config.extensionId) missing.push('extensionId');
  if (!process.env.CWS_ACCESS_TOKEN && !config.serviceAccount) missing.push('serviceAccount');
  return missing;
}

function findGcloud() {
  if (process.env.GCLOUD) return process.env.GCLOUD;
  const known = '/opt/homebrew/share/google-cloud-sdk/bin/gcloud';
  if (fs.existsSync(known)) return known;
  return 'gcloud';
}

function getAccessToken(config) {
  if (process.env.CWS_ACCESS_TOKEN) return process.env.CWS_ACCESS_TOKEN.trim();
  const token = execFileSync(
    findGcloud(),
    [
      'auth',
      'print-access-token',
      `--impersonate-service-account=${config.serviceAccount}`,
      `--scopes=${SCOPE}`,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  if (!token) throw new Error('gcloud returned an empty access token');
  return token;
}

async function api(token, method, url, body, extraHeaders = {}) {
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...extraHeaders },
    body,
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 500) };
    }
  }
  if (!response.ok) {
    const detail = data?.error?.message || data?.raw || response.statusText || 'request failed';
    throw new Error(`${method} ${new URL(url).pathname} (${response.status}): ${detail}`);
  }
  return data;
}

function buildZip() {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'package.mjs')], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const zipPath = path.join(root, 'release', `open-mini-apps-${manifest.version}.zip`);
  if (!fs.existsSync(zipPath)) throw new Error(`Expected ${zipPath} after packaging`);
  return zipPath;
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function fetchStatus(token, itemBase) {
  return api(token, 'GET', `${API_BASE}${itemBase}:fetchStatus`);
}

async function main() {
  const config = loadConfig();
  const missing = missingConfig(config);
  if (missing.length > 0) {
    throw new Error(
      [
        `Missing Chrome Web Store config: ${missing.join(', ')}.`,
        `Edit ${config.configPath} or set CWS_PUBLISHER_ID, CWS_EXTENSION_ID and CWS_SERVICE_ACCOUNT.`,
        'One-time setup: upload version 1 in https://chrome.google.com/webstore/devconsole and register the service account email in Dashboard -> Account.',
      ].join('\n'),
    );
  }

  const token = getAccessToken(config);
  const itemBase = `/v2/publishers/${encodeURIComponent(config.publisherId)}/items/${encodeURIComponent(config.extensionId)}`;

  if (args.has('--status')) {
    console.log(JSON.stringify(await fetchStatus(token, itemBase), null, 2));
    return;
  }

  const zipPath = buildZip();
  const zip = fs.readFileSync(zipPath);
  console.log(`Uploading ${path.relative(root, zipPath)} (v${manifest.version}, ${zip.length} bytes)…`);
  const upload = await api(
    token,
    'POST',
    `${API_BASE}/upload${itemBase}:upload`,
    zip,
    { 'Content-Type': 'application/zip' },
  );
  let uploadState = upload?.uploadState;
  for (let attempt = 0; attempt < 30 && uploadState === 'IN_PROGRESS'; attempt += 1) {
    await sleep(2000);
    const status = await fetchStatus(token, itemBase);
    uploadState = status?.uploadState || uploadState;
  }
  if (uploadState === 'IN_PROGRESS') {
    throw new Error('Upload stayed IN_PROGRESS; check the Chrome Web Store Developer Dashboard.');
  }
  console.log(`Upload complete (${uploadState || 'state not reported'}).`);

  if (args.has('--no-publish')) {
    console.log('Uploaded without submitting for review (--no-publish).');
    return;
  }

  const publish = await api(token, 'POST', `${API_BASE}${itemBase}:publish`);
  console.log(`Submitted for review: ${JSON.stringify(publish ?? {})}`);
  const status = await fetchStatus(token, itemBase);
  console.log(`Item status: ${JSON.stringify(status ?? {})}`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
