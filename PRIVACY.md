# Privacy Policy — Open Mini Apps (Chrome Extension)

Effective date: December 28, 2026

Open Mini Apps is a Chrome side-panel launcher for mini-apps published at
<https://sobabear.com/mini-apps/>. It is published by sobabear ("we", "us").

## What the extension does not collect

- We do not collect, store, or transmit personal information, browsing history, or usage analytics.
- The extension has no accounts, ads, trackers, or third-party analytics.
- We do not sell or share data with anyone.

## Data the extension stores on your device

The extension keeps two items in `chrome.storage.local` on your device:

- the last verified mini-app catalog (public listing data from sobabear.com)
- the IDs of up to five mini-apps you recently opened

This data stays in your browser profile and is not sent to us or anyone else. Removing the
extension deletes it.

## Network requests

- The extension requests `https://sobabear.com/mini-apps/v1/catalog.json` to refresh the catalog and
  loads app icons from `https://sobabear.com`.
- When you click a mini-app, the extension opens its web page on `https://sobabear.com` in a new tab.
  Mini-apps run on sobabear.com and may make their own requests as described in each mini-app's
  privacy summary; the extension does not download or run mini-app code itself.
- Standard server logs (such as IP address and user agent) may be processed by sobabear.com's
  hosting provider when these requests are made.

## Permissions

| Permission | Why the extension needs it |
| --- | --- |
| `sidePanel` | Show the Open Mini Apps launcher in Chrome's side panel. |
| `storage` | Keep the cached catalog and recent-app list locally on your device. |
| `https://sobabear.com/*` | Fetch the signed catalog and app icons from sobabear.com. |

## Changes

We may update this policy by posting a new version at this URL. Material changes will be noted in
the extension's release notes.

## Contact

Questions about this policy: <aringod7@gmail.com>
