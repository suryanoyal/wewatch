// Background Service Worker

// Listen for tab updates to intercept SyncWatch room links
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    try {
      const url = new URL(tab.url);
      
      // Intercept invite links matching syncwatch.app/room/XXXX
      if (url.hostname === 'syncwatch.app' || url.hostname === 'www.syncwatch.app') {
        const pathParts = url.pathname.split('/');
        // Format: /room/ABCD1234
        if (pathParts[1] === 'room' && pathParts[2] && pathParts[2].length === 8) {
          const roomId = pathParts[2].toUpperCase();
          
          // Store room ID in chrome storage as pending
          chrome.storage.local.set({ pendingRoomId: roomId }, () => {
            console.log(`Saved pending room code: ${roomId}`);
            
            // Show notification
            chrome.action.setBadgeText({ text: "JOIN", tabId: tabId });
            chrome.action.setBadgeBackgroundColor({ color: "#BA2228", tabId: tabId });
          });
        }
      }
    } catch (e) {
      console.error("Error parsing tab URL: ", e);
    }
  }
});

// Handle messages from content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (!tabId) return;

  if (request.action === "SET_BADGE") {
    if (request.active) {
      chrome.action.setBadgeText({ text: "LIVE", tabId: tabId });
      chrome.action.setBadgeBackgroundColor({ color: "#22C55E", tabId: tabId });
    } else {
      chrome.action.setBadgeText({ text: "", tabId: tabId });
    }
    sendResponse({ success: true });
  }
});

// Handle extension installed event
chrome.runtime.onInstalled.addListener(() => {
  console.log("SyncWatch Extension Installed Successfully.");
});
