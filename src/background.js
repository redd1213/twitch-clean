const counts = new Map();

chrome.action.setBadgeBackgroundColor({ color: '#9146FF' });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'twab:count' && sender.tab && sender.tab.id != null) {
    const tabId = sender.tab.id;
    const count = Number(msg.count) || 0;
    counts.set(tabId, count);
    chrome.action.setBadgeText({ tabId, text: count > 0 ? String(count) : '' });
    return;
  }

  if (msg.type === 'twab:get') {
    sendResponse({ count: counts.get(msg.tabId) || 0 });
    return false;
  }
});

try {
  chrome.tabs.onRemoved.addListener((tabId) => counts.delete(tabId));
} catch {
  /* l'API tabs peut être indisponible selon les permissions */
}
