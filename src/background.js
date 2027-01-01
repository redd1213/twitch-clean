importScripts('updater.js');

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

// ---------- Mise a jour en un clic (GitHub Releases) ----------

let updateAvailable = false;

// Un badge par onglet (tabId) prime sur le badge global : on recalcule donc
// le texte de chaque onglet connu pour ne jamais masquer "MAJ" avec le compteur.
function applyTabBadge(tabId) {
  try {
    const count = counts.get(tabId) || 0;
    chrome.action.setBadgeText({
      tabId,
      text: updateAvailable ? 'MAJ' : count > 0 ? String(count) : ''
    });
  } catch {
    /* onglet ferme */
  }
}

function setUpdateBadge(available) {
  updateAvailable = !!available;
  try {
    if (updateAvailable) {
      chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
      chrome.action.setBadgeText({ text: 'MAJ' });
    } else {
      chrome.action.setBadgeText({ text: '' });
      chrome.action.setBadgeBackgroundColor({ color: '#9146FF' });
    }
    for (const tabId of counts.keys()) applyTabBadge(tabId);
  } catch {
    /* badge indisponible */
  }
}

// ---------- Interrupteur maitre : active/desactive les regles reseau ----------

async function applyEnabledSetting(enabled) {
  try {
    if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateEnabledRulesets) return;
    if (enabled === false) {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ['ads'] });
    } else {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: ['ads'] });
    }
  } catch {
    /* regles indisponibles : le reste du blocage continue */
  }
}

async function syncEnabledSetting() {
  try {
    const stored = await chrome.storage.local.get({ enabled: true });
    await applyEnabledSetting(stored.enabled !== false);
  } catch {
    /* ignore */
  }
}

try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.enabled) {
      applyEnabledSetting(changes.enabled.newValue !== false);
    }
  });
} catch {
  /* storage indisponible */
}

async function clearUpdateNotifications() {
  try {
    if (!chrome.notifications) return;
    const all = await chrome.notifications.getAll();
    for (const id of Object.keys(all || {})) {
      if (id.indexOf('twab-update-') === 0) chrome.notifications.clear(id);
    }
  } catch {
    /* notifications indisponibles */
  }
}

async function handleUpdateState(available, latest) {
  setUpdateBadge(available);
  if (!available || !latest) {
    await clearUpdateNotifications();
    return;
  }
  try {
    const stored = await chrome.storage.local.get({ notifiedFor: '' });
    if (stored.notifiedFor === latest) return;
    await chrome.storage.local.set({ notifiedFor: latest });
    if (!chrome.notifications) return;
    chrome.notifications.create('twab-update-' + latest, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: 'Twitch Clean',
      message: 'Mise à jour ' + latest + ' disponible. Cliquez ici pour l\'installer.',
      priority: 2
    });
  } catch {
    /* pas bloquant */
  }
}

async function checkUpdate(force) {
  try {
    const info = await TCUpdater.checkForUpdate({
      force: !!force,
      throttleMs: TCUpdater.BG_CHECK_THROTTLE_MS
    });
    if (info) await handleUpdateState(!!info.available, info.latest || '');
    return info;
  } catch {
    return null;
  }
}

// Apres une mise a jour en un clic, la nouvelle version recharge les onglets
// Twitch ouverts pour que le nouveau code s'injecte tout de suite.
async function reloadTwitchTabsIfNeeded() {
  try {
    const stored = await chrome.storage.local.get({ reloadTwitchTabs: false });
    if (!stored.reloadTwitchTabs) return;
    await chrome.storage.local.set({ reloadTwitchTabs: false });
    const tabs = await chrome.tabs.query({ url: '*://*.twitch.tv/*' });
    for (const tab of tabs) {
      if (tab && tab.id != null) {
        try {
          await chrome.tabs.reload(tab.id);
        } catch {
          /* onglet ferme entre-temps */
        }
      }
    }
  } catch {
    /* ignore */
  }
}

function ensureUpdateAlarm() {
  try {
    if (!chrome.alarms) return;
    chrome.alarms.get(TCUpdater.ALARM_NAME, (alarm) => {
      if (chrome.runtime.lastError) return;
      if (!alarm) {
        chrome.alarms.create(TCUpdater.ALARM_NAME, {
          delayInMinutes: 1,
          periodInMinutes: TCUpdater.ALARM_PERIOD_MIN
        });
      }
    });
  } catch {
    /* alarms indisponibles */
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureUpdateAlarm();
  checkUpdate(true);
  reloadTwitchTabsIfNeeded();
});

chrome.runtime.onStartup.addListener(() => {
  checkDiskVersion();
  ensureUpdateAlarm();
  checkUpdate(true);
  reloadTwitchTabsIfNeeded();
});

try {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === TCUpdater.ALARM_NAME) {
      checkUpdate(true);
      checkDiskVersion();
    }
  });
} catch {
  /* alarms indisponibles */
}

try {
  chrome.notifications.onClicked.addListener((id) => {
    if (typeof id === 'string' && id.indexOf('twab-update-') === 0) {
      chrome.notifications.clear(id);
      chrome.tabs.create({ url: chrome.runtime.getURL('src/update.html') });
    }
  });
} catch {
  /* notifications indisponibles */
}

try {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const url = (tab && tab.url) || changeInfo.url || '';
    if (url.includes('twitch.tv')) {
      checkDiskVersion();
      checkUpdate(false);
      reloadTwitchTabsIfNeeded();
    }
  });
} catch {
  /* l'API tabs peut etre indisponible selon les permissions */
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  checkDiskVersion();

  if (msg.type === 'twab:update-result') {
    // Seules nos pages d'extension (popup) peuvent annoncer un etat de MAJ.
    if (sender && sender.tab) return;
    handleUpdateState(!!msg.available, msg.latest || '');
    return;
  }

  if (msg.type === 'twab:count' && sender.tab && sender.tab.id != null) {
    const tabId = sender.tab.id;
    const count = Number(msg.count) || 0;
    counts.set(tabId, count);
    applyTabBadge(tabId);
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
  /* l'API tabs peut etre indisponible selon les permissions */
}

// Au demarrage du service worker (y compris apres chrome.runtime.reload()).
syncEnabledSetting();
ensureUpdateAlarm();
checkUpdate(false);
reloadTwitchTabsIfNeeded();
