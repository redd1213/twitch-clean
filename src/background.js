const counts = new Map();

chrome.action.setBadgeBackgroundColor({ color: '#9146FF' });

// Mise a jour en place : le script Twitch-Clean.bat remplace les fichiers
// de l'extension dans son dossier. Quand le manifeste sur disque a change de
// version, l'extension se recharge d'elle-meme pour prendre le nouveau code.
let lastDiskCheck = 0;
let reloading = false;

async function checkDiskVersion() {
  if (reloading) return;
  const now = Date.now();
  if (now - lastDiskCheck < 10000) return;
  lastDiskCheck = now;
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + now, {
      cache: 'no-store'
    });
    if (!res.ok) return;
    const disk = await res.json();
    const current = chrome.runtime.getManifest().version;
    if (disk && disk.version && disk.version !== current) {
      reloading = true;
      chrome.runtime.reload();
    }
  } catch {
    /* pas bloquant : l'utilisateur peut cliquer Actualiser */
  }
}

chrome.runtime.onStartup.addListener(checkDiskVersion);

try {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const url = (tab && tab.url) || changeInfo.url || '';
    if (url.includes('twitch.tv')) checkDiskVersion();
  });
} catch {
  /* l'API tabs peut être indisponible selon les permissions */
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  checkDiskVersion();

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
