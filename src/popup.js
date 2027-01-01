const toggle = document.getElementById('enabled');
const aggressive = document.getElementById('aggressive');
const stripToggle = document.getElementById('strip');
const skipToggle = document.getElementById('skip-midroll');
const statusEl = document.getElementById('status');
const vaftStatusEl = document.getElementById('vaft-status');
const stripStatusEl = document.getElementById('strip-status');
const skipStatusEl = document.getElementById('skip-status');
const countEl = document.getElementById('count');
const logsEl = document.getElementById('logs');
const copyBtn = document.getElementById('copy-logs');
const scriptStatusEl = document.getElementById('script-status');
const repairBtn = document.getElementById('repair');

const updateBox = document.getElementById('update-box');
const updateTitle = document.getElementById('update-title');
const updateVersion = document.getElementById('update-version');
const updateText = document.getElementById('update-text');
const updateNowBtn = document.getElementById('update-now');
const updateCheckBtn = document.getElementById('update-check');

const currentVersion = chrome.runtime.getManifest().version;
let currentLogs = [];
let activeTabId = null;
let updateBusy = false;

function sendUpdateState(available, latest) {
  try {
    chrome.runtime.sendMessage(
      { type: 'twab:update-result', available: !!available, latest: latest || '' },
      () => void chrome.runtime.lastError
    );
  } catch {
    /* service worker indisponible */
  }
}

function renderUpdate(info) {
  if (!info) return;
  updateBox.classList.remove('is-available', 'is-error');
  updateNowBtn.hidden = true;
  updateNowBtn.disabled = false;
  updateNowBtn.textContent = 'Mettre à jour';
  updateNowBtn.classList.remove('is-busy');
  updateCheckBtn.disabled = false;
  updateText.style.color = '';

  if (info.error) {
    updateBox.classList.add('is-error');
    updateTitle.textContent = 'Mises à jour';
    updateVersion.textContent = 'v' + currentVersion;
    updateText.textContent = 'Vérification impossible : ' + info.error;
    updateText.style.color = '#ff8a8a';
    return;
  }
  if (info.available) {
    updateBox.classList.add('is-available');
    updateTitle.textContent = 'Mise à jour disponible';
    updateVersion.textContent = 'v' + info.latest;
    updateText.textContent =
      'Version ' +
      info.latest +
      ' disponible (actuelle : ' +
      currentVersion +
      '). Un clic installe la mise à jour et recharge Twitch.';
    updateNowBtn.hidden = false;
    return;
  }
  updateTitle.textContent = 'Mises à jour';
  updateVersion.textContent = 'v' + currentVersion;
  updateText.textContent = 'À jour (version ' + currentVersion + ').';
}

async function refreshUpdate(force) {
  if (updateBusy) return;
  updateCheckBtn.disabled = true;
  updateBox.classList.remove('is-available', 'is-error');
  if (!updateText.textContent || force || /Vérification impossible/.test(updateText.textContent)) {
    updateText.textContent = 'Vérification de la dernière version…';
    updateText.style.color = '';
  }
  try {
    const info = await TCUpdater.checkForUpdate({ force: !!force, throttleMs: TCUpdater.CHECK_THROTTLE_MS });
    renderUpdate(info);
    sendUpdateState(!!info.available, info.latest || '');
  } catch (err) {
    updateBox.classList.add('is-error');
    updateText.textContent = 'Vérification impossible : ' + (err && err.message ? err.message : err);
    updateText.style.color = '#ff8a8a';
    updateCheckBtn.disabled = false;
  }
}

async function applyUpdateFromPopup() {
  if (updateBusy) return;
  updateBusy = true;
  updateNowBtn.disabled = true;
  updateNowBtn.textContent = 'Mise à jour…';
  updateCheckBtn.disabled = true;
  updateBox.classList.add('is-available');
  updateText.style.color = '';
  updateText.textContent = 'Préparation du dossier TwitchClean…';
  try {
    const dir = await TCUpdater.prepareDirectory();
    const result = await TCUpdater.applyUpdate(dir, {
      onStatus: (status) => {
        if (status && status.message) {
          updateText.style.color = '';
          updateText.textContent = status.message;
        }
      }
    });
    if (!result.updated) {
      updateBusy = false;
      renderUpdate({ available: false, latest: result.latest || '' });
      return;
    }
    updateText.textContent =
      'Mise à jour ' + result.latest + ' installée. Rechargement de l\'extension et des onglets Twitch…';
    sendUpdateState(false, result.latest);
    await TCUpdater.reloadAfterUpdate();
  } catch (err) {
    updateBusy = false;
    updateNowBtn.disabled = false;
    updateNowBtn.textContent = 'Réessayer';
    updateCheckBtn.disabled = false;
    updateBox.classList.remove('is-available');
    updateBox.classList.add('is-error');
    updateText.textContent = 'Mise à jour impossible : ' + (err && err.message ? err.message : err);
    updateText.style.color = '#ff8a8a';
  }
}

function renderStatus(enabled) {
  statusEl.textContent = enabled ? 'Protection active' : 'Protection désactivée';
  statusEl.style.color = enabled ? '' : '#ff8a8a';
}

function renderVaft(active) {
  vaftStatusEl.textContent = active ? 'Expérimental · actif' : 'Expérimental · désactivé';
  vaftStatusEl.style.color = active ? '' : '#ff8a8a';
}

function renderStrip(active) {
  stripStatusEl.textContent = active ? 'Expérimental · actif' : 'Expérimental · désactivé';
  stripStatusEl.style.color = active ? '' : '#ff8a8a';
}

function renderSkip(active) {
  skipStatusEl.textContent = active ? 'Expérimental · actif' : 'Expérimental · désactivé';
  skipStatusEl.style.color = active ? '' : '#ff8a8a';
}

function renderLogs(value) {
  let logs = Array.isArray(value) ? value.slice() : [];

  // On n'affiche que la session courante (le dernier demarrage de script).
  for (let i = logs.length - 1; i >= 0; i--) {
    if (logs[i].includes('content script isolé prêt')) {
      logs = logs.slice(i);
      break;
    }
  }

  currentLogs = logs;
  logsEl.textContent = currentLogs.length
    ? currentLogs.join('\n')
    : "Aucun journal.\nRecharge Twitch (F5) puis rouvre ce popup.";
  logsEl.scrollTop = logsEl.scrollHeight;
}

function pingTab(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: 'twab:ping' }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else if (!response || !response.ok) {
        resolve({ ok: false, error: 'aucune réponse du script de contenu' });
      } else {
        resolve({ ok: true });
      }
    });
  });
}

function renderScriptStatus(result, manual) {
  if (result.ok) {
    scriptStatusEl.textContent = manual
      ? 'Scripts : injectés manuellement ✓ (fais F5 pour un blocage complet)'
      : 'Scripts : actifs ✓';
    scriptStatusEl.style.color = '#7ee787';
    repairBtn.hidden = true;
  } else {
    scriptStatusEl.textContent = 'Scripts : inactifs — ' + result.error;
    scriptStatusEl.style.color = '#ff8a8a';
    repairBtn.hidden = activeTabId == null;
  }
}

async function repair() {
  if (activeTabId == null) return;
  repairBtn.disabled = true;
  repairBtn.textContent = 'Injection…';
  try {
    await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      files: ['src/isolated.js']
    });
    await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      files: ['src/main.js'],
      world: 'MAIN'
    });
    await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      files: ['src/hls.js'],
      world: 'MAIN'
    });
    renderScriptStatus(await pingTab(activeTabId), true);
  } catch (err) {
    scriptStatusEl.textContent = 'Injection impossible : ' + (err && err.message ? err.message : err);
    scriptStatusEl.style.color = '#ff8a8a';
  } finally {
    repairBtn.disabled = false;
    repairBtn.textContent = 'Injecter sur cet onglet';
  }
}

async function init() {
  const stored = await chrome.storage.local.get({
    enabled: true,
    aggressive: true,
    strip: true,
    skipMidroll: false,
    logs: []
  });
  toggle.checked = stored.enabled !== false;
  aggressive.checked = stored.aggressive !== false;
  stripToggle.checked = stored.strip !== false;
  skipToggle.checked = stored.skipMidroll === true;
  renderStatus(toggle.checked);
  renderVaft(aggressive.checked);
  renderStrip(stripToggle.checked);
  renderSkip(skipToggle.checked);
  renderLogs(stored.logs);
  refreshUpdate(false);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id == null) {
      scriptStatusEl.textContent = 'Aucun onglet actif.';
      return;
    }

    activeTabId = tab.id;

    // Sans permission "tabs", tab.url est absent pour tout onglet hors de nos
    // domaines autorises : traiter ce cas comme "pas un onglet Twitch".
    let isTwitch = false;
    if (typeof tab.url === 'string') {
      try {
        const host = new URL(tab.url).hostname.toLowerCase();
        isTwitch = host === 'twitch.tv' || host.endsWith('.twitch.tv');
      } catch {
        isTwitch = false;
      }
    }
    if (!isTwitch) {
      scriptStatusEl.textContent = 'Ouvre un onglet Twitch.tv pour tester.';
      scriptStatusEl.style.color = 'var(--muted)';
      repairBtn.hidden = true;
      return;
    }

    chrome.runtime.sendMessage({ type: 'twab:get', tabId: tab.id }, (res) => {
      if (chrome.runtime.lastError) return;
      countEl.textContent = String((res && res.count) || 0);
    });

    const result = await pingTab(tab.id);
    renderScriptStatus(result, false);
  } catch {
    /* onglet non interrogeable */
  }
}

toggle.addEventListener('change', async () => {
  await chrome.storage.local.set({ enabled: toggle.checked });
  renderStatus(toggle.checked);
});

aggressive.addEventListener('change', async () => {
  await chrome.storage.local.set({ aggressive: aggressive.checked });
  renderVaft(aggressive.checked);
});

stripToggle.addEventListener('change', async () => {
  await chrome.storage.local.set({ strip: stripToggle.checked });
  renderStrip(stripToggle.checked);
});

skipToggle.addEventListener('change', async () => {
  await chrome.storage.local.set({ skipMidroll: skipToggle.checked });
  renderSkip(skipToggle.checked);
});

repairBtn.addEventListener('click', repair);

updateNowBtn.addEventListener('click', applyUpdateFromPopup);

updateCheckBtn.addEventListener('click', () => {
  refreshUpdate(true);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.logs) renderLogs(changes.logs.newValue);
});

copyBtn.addEventListener('click', async () => {
  const text = currentLogs.length ? currentLogs.join('\n') : 'Aucun journal.';
  let ok = false;

  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = false;
  }

  if (!ok) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
  }

  copyBtn.textContent = ok ? 'Copié !' : 'Échec';
  setTimeout(() => {
    copyBtn.textContent = 'Copier';
  }, 1500);
});

init();
