/**
 * Service worker for the Open Mini Apps side-panel launcher.
 * Clicking the toolbar action opens the side panel declared in manifest.json.
 */

async function enableActionPanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.warn('Could not set side panel behavior', error);
  }
}

chrome.runtime.onInstalled.addListener(enableActionPanel);
chrome.runtime.onStartup.addListener(enableActionPanel);
enableActionPanel();
