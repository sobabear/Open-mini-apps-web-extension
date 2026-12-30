# Chrome Web Store submission guide

Everything the Chrome Web Store Developer Dashboard asks for is in this folder:

- `metadata.json` — listing copy (English and Korean), privacy-practice answers, permission
  justifications and asset paths.
- `screenshots/` — four 1280x800 JPEG store screenshots (`01-browse`, `02-search`, `03-recent`,
  `04-dark`).
- `promo/small-promo-440x280.jpg` — optional small promo tile.
- `../icons/icon128.png` — store icon (128x128 PNG already in the manifest).
- `../PRIVACY.md` — privacy policy to host at a public URL
  (`https://github.com/sobabear/Open-mini-apps-web-extension/blob/main/PRIVACY.md` once pushed).

## 1. Build and check

```bash
npm test
npm run package
```

`npm run package` writes `release/open-mini-apps-<version>.zip` with `manifest.json` at the ZIP
root and only the runtime files (`manifest.json`, `src/`, `icons/`, `_locales/`). Do not zip the
repository folder itself.

Before every new upload, bump `version` in `manifest.json` (and `package.json`).

## 2. Create the item

1. Open the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and register as a developer if needed (one-time fee, 2-step verification).
2. Click **Add new item** and upload `release/open-mini-apps-1.1.0.zip`.
3. Fill in the tabs below, then click **Submit for review**.

## 3. Store listing tab

| Field | Value |
| --- | --- |
| Title | `Open Mini Apps` |
| Summary | `Browse and open Open Mini Apps mini-apps from a side panel. Mini-apps run on sobabear.com in a regular tab.` |
| Description (English) | `storeListing.detailedDescription.en` in `metadata.json` |
| Description (Korean, optional localization) | `storeListing.detailedDescription.ko` in `metadata.json` |
| Category | `Productivity` (Tools is also a reasonable fit) |
| Language | `English` (add `Korean` as a localized listing if desired) |
| Homepage URL | `https://sobabear.com/mini-apps/` |
| Support URL | `https://github.com/sobabear/Open-mini-apps-web-extension` |
| Support email | `aringod7@gmail.com` |
| Store icon | `icons/icon128.png` |
| Screenshots | `store/screenshots/01-browse.jpg` through `04-dark.jpg` (1280x800, 4 of max 5) |
| Small promo tile | `store/promo/small-promo-440x280.jpg` (optional) |

## 4. Privacy practices tab

**Single purpose**

> Open Mini Apps is a single-purpose side-panel launcher: it lets users browse the Open Mini Apps
> catalog published on sobabear.com and open a selected mini-app in a browser tab. All features serve
> this one purpose.

**Permission justifications**

| Permission | Justification |
| --- | --- |
| `sidePanel` | Provides the extension's entire user interface: a Chrome side panel that lists mini-apps from the verified catalog. |
| `storage` | Stores the last verified catalog on the local device for offline browsing, a local list of up to five recently opened mini-app IDs, and the version last opened for each mini-app (used only for New/Updated badges). Nothing is sent off the device. |
| `https://sobabear.com/*` | Fetches the signed mini-app catalog (`https://sobabear.com/mini-apps/v1/catalog.json`), app icons and screenshots from the catalog origin, and checks for an already-open mini-app tab on sobabear.com. The extension does not inject scripts or read data on other sites. |

**Remote code** — select **No, I am not using remote code**. The extension fetches a JSON catalog as
data, displays app icons as images, and opens mini-app web pages in regular browser tabs. It never
downloads, bundles or executes mini-app JavaScript.

**Data usage** — select that the extension does **not** collect user data. The extension has no
analytics, accounts, ads or third-party requests; `chrome.storage.local` only holds the catalog
cache, the recent-app ID list and the opened-version baseline.

**Privacy policy URL**

```
https://github.com/sobabear/Open-mini-apps-web-extension/blob/main/PRIVACY.md
```

(Publish `PRIVACY.md` in the GitHub repository before submitting.)

## 5. Distribution tab

- Visibility: **Public** for release. Use **Unlisted** or **Private + trusted testers** for a
  pre-release check.
- Pricing: free.
- Regions: all regions.

## 6. After submission

- Review normally takes from a few hours to several days; a first-time publisher may wait longer.
- When approved, the listing is live at its Chrome Web Store URL and Chrome updates installed copies
  automatically.
- For an update: change code, bump the manifest version, run `npm test`, `npm run package`, upload
  the new ZIP under **Package**, and submit for review again.

## API automation for later releases

After the first upload and submission in the dashboard, later versions can be published with the
Chrome Web Store API v2:

1. In Google Cloud project `playstorecicd-518918`, the Chrome Web Store API and IAM Service Account
   Credentials API are enabled and the service account
   `chrome-webstore-publisher@playstorecicd-518918.iam.gserviceaccount.com` exists.
2. Add that service account email under Developer Dashboard → **Account**.
3. Copy the **Publisher ID** (Publisher → Settings) and **Extension ID** (item → Package) into
   `~/.config/chrome-webstore/config.json`:

```json
{
  "publisherId": "<PUBLISHER_ID>",
  "extensionId": "<EXTENSION_ID>",
  "serviceAccount": "chrome-webstore-publisher@playstorecicd-518918.iam.gserviceaccount.com"
}
```

Then bump `version` in `manifest.json`/`package.json` and run:

```bash
npm test
npm run publish                 # build ZIP, upload, wait, submit for review, print status
npm run publish -- --no-publish # upload only
npm run publish -- --status     # check upload/review status
```

The script uses `gcloud auth print-access-token --impersonate-service-account=...` with the
`chromewebstore` scope. If gcloud impersonation is unavailable, set `CWS_ACCESS_TOKEN`. The old
OAuth refresh-token flow also still works with the same v2 endpoints.
