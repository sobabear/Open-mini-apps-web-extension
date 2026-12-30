# Open Mini Apps for Chrome

A Manifest V3 side-panel launcher for [Open Mini Apps](https://sobabear.com/mini-apps/) mini-apps.

Click the toolbar icon to browse the published catalog, search or filter by category, and open any
mini-app in a regular browser tab. The extension verifies the publisher's signed catalog before
showing it and keeps the last verified copy for offline browsing.

## Why a launcher and not a package host?

Chrome extensions may not run downloaded code under Manifest V3, so this extension does not install
or execute signed `package.zip` mini-app packages. Instead it opens each mini-app's browser copy on
`sobabear.com` (through `/mini-apps/<slug>/launch`), which is the same code the web directory already
serves. Mini-apps keep their browser fallbacks for native operations and store their data on
`sobabear.com` under `miniapp:<app id>`, exactly as they do in a normal browser tab.

## Features

- Side panel with search across names, subtitles, descriptions, tags and categories in every
  language the catalog provides, ranked so name matches come first.
- Category filter chips with live counts for the current search, plus quick toggles for apps that
  work fully offline and apps that collect no data.
- App details view with screenshots, the full description, release notes, the privacy summary,
  version and other facts, and a link to the app's page.
- Keyboard quick launcher: `Alt+Shift+M` opens the panel, `/` or `Ctrl+K` (`Cmd+K`) focuses search,
  arrow keys move through results, and Enter opens the first match. Change the shortcut at
  `chrome://extensions/shortcuts`.
- Recently opened apps (up to five), saved locally in `chrome.storage.local`.
- "New" and "Updated" badges comparing the catalog with the app versions you have opened, plus a
  toolbar badge count that clears as you open those apps.
- Clicking an app switches to its already-open tab instead of opening a duplicate.
- Ed25519 signature verification of the catalog envelope using the publisher's pinned public keys
  from `Open-Mini-Apps/contract/trusted-keys.json`.
- Cached catalog with a "Verified" / "Saved copy" status line, rollback protection by catalog
  sequence number, and a clear error state with Retry when no copy is available.
- Light and dark appearance, keyboard-friendly controls, and English/Korean UI strings.

## Install (unpacked)

1. Open `chrome://extensions` in Chrome 116 or later.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this repository folder.
4. Pin **Open Mini Apps** and click its toolbar icon to open the side panel.

There is no build step and no dependency to install.

## How it works

- `src/catalog.js` fetches nothing itself; it verifies and parses the envelope:
  - envelope format: `snapnote-miniapp-catalog`
  - signature: Ed25519 over `"snapnote-miniapp-catalog/v1\n"` followed by the exact decoded payload
    bytes
  - trusted keys: `sobabear-2026-a` and `sobabear-2026-backup` (pinned copies)
  - at least one signature must verify with a trusted key that the payload does not revoke
  - it also holds the pure search, filter, category-count, URL, tab-pattern and new/updated helpers
- `src/panel.js` loads the cached catalog first, then fetches
  `https://sobabear.com/mini-apps/v1/catalog.json` with `cache: "no-store"`, verifies it, saves it
  when its sequence is not older than the cached one, and renders the list.
- Clicking an app opens `https://sobabear.com/mini-apps/<slug>/launch` in a tab (or switches to an
  already-open tab showing that app version) and updates the recent list.
- The first verified catalog records a baseline of app versions in `chrome.storage.local`. Later
  refreshes compare against the versions you have opened to show "New" and "Updated" badges; opening
  an app records its version and clears its badge.
- `src/background.js` sets the side panel to open when the toolbar action is clicked; the
  `_execute_action` command lets `Alt+Shift+M` trigger the same action.

## Permissions

| Permission | Why |
| --- | --- |
| `sidePanel` | Show the launcher in Chrome's side panel. |
| `storage` | Cache the verified catalog, remember recently opened apps, and keep the opened-version baseline for badges, all locally. |
| `https://sobabear.com/*` (host permission) | Fetch the catalog, load app icons and screenshots from the catalog origin, open mini-app web copies, and check whether an app's tab is already open. |

The extension sends no analytics and collects no data.

## Project layout

```
manifest.json          Manifest V3 definition
_locales/en/           English UI strings (default)
_locales/ko/           Korean UI strings
icons/                 Extension icons (SVG source and generated PNGs)
src/background.js      Service worker: opens the side panel on action click
src/catalog.js         Pure catalog verification, search, URL and recent-list helpers
src/panel.html         Side panel markup
src/panel.css          Side panel styles (light and dark)
src/panel.js           Side panel controller
test/catalog.test.js   Node unit tests for src/catalog.js
```

## Development

Requires Node.js 22 or later for the tests.

```bash
npm test
```

The tests cover signature verification with generated Ed25519 keys, tampered and revoked catalogs,
localized strings, search ranking, category and quick filters, category counts, launch, icon,
screenshot, canonical and tab-pattern URLs, new/updated comparison, the recent list, and the
sequence rollback guard. The pinned keys are also checked against the publisher contract.

To regenerate the PNG icons from `icons/icon.svg` (needs `rsvg-convert`):

```bash
for size in 16 32 48 128; do
  rsvg-convert -w "$size" -h "$size" icons/icon.svg -o "icons/icon${size}.png"
done
```

## Release

Chrome Web Store listing copy, permission justifications, data-usage answers and the submission
checklist live in [store/SUBMISSION.md](store/SUBMISSION.md) and
[store/metadata.json](store/metadata.json). Screenshots and the small promo tile are under
`store/`; the privacy policy is [PRIVACY.md](PRIVACY.md).

```bash
npm test
npm run package          # writes release/open-mini-apps-<version>.zip
npm run publish          # build, upload and submit for review through the Chrome Web Store API
```

The ZIP contains only `manifest.json`, `src/`, `icons/` and `_locales/`, with `manifest.json` at the
root. Bump `version` in `manifest.json` (and `package.json`) before every new upload.

### Automated publish

`npm run publish` uses the Chrome Web Store API v2. One-time setup:

1. Upload the first version in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and fill the Store listing and Privacy tabs (the API cannot create a new item).
2. Create a Google Cloud service account, enable the Chrome Web Store API and IAM Service Account
   Credentials API, and register the service account email in Dashboard → **Account**.
3. Put the Publisher ID (Publisher → Settings), Extension ID (item Package tab) and service account
   in `~/.config/chrome-webstore/config.json`:

```json
{
  "publisherId": "...",
  "extensionId": "...",
  "serviceAccount": "name@project.iam.gserviceaccount.com"
}
```

The script obtains a short-lived token with
`gcloud auth print-access-token --impersonate-service-account=... --scopes=https://www.googleapis.com/auth/chromewebstore`
(or uses `CWS_ACCESS_TOKEN` when set), uploads the ZIP, waits for the upload to finish, calls
`publish`, and prints the item status. `npm run publish -- --no-publish` uploads without submitting,
and `npm run publish -- --status` only prints the current status. `CWS_PUBLISHER_ID`,
`CWS_EXTENSION_ID` and `CWS_SERVICE_ACCOUNT` override the config file.

## Notes and limits

- The extension is a launcher, not a native host: it does not inject `window.SnapnoteMiniApp`, does
  not provide Runtime 2–6 native operations, and does not claim a host id in the contract.
- Mini-app data is stored by the `sobabear.com` web copy, not inside the extension. The extension
  itself only stores the catalog cache, the recent-app list and the app-version baseline used for
  "New" and "Updated" badges.
- Offline support applies to browsing the saved catalog; a mini-app still needs the network the
  first time its browser copy is loaded, unless the browser has it cached.
- Public keys are copied from `Open-Mini-Apps/contract/trusted-keys.json`; if the publisher rotates
  keys, update `TRUSTED_KEYS` in `src/catalog.js` and release a new extension version.
