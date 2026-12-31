const statusBox = document.getElementById('status-box');
const statusTitle = document.getElementById('status-title');
const statusText = document.getElementById('status-text');
const versionText = document.getElementById('version-text');
const updateNowBtn = document.getElementById('update-now');
const recheckBtn = document.getElementById('recheck');

const currentVersion = chrome.runtime.getManifest().version;
let busy = false;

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

function setStatus(kind, title, message) {
  statusBox.classList.remove('available', 'error');
  if (kind === 'available') statusBox.classList.add('available');
  if (kind === 'error') statusBox.classList.add('error');
  statusTitle.textContent = title;
  statusText.textContent = message;
}

function renderUpdate(info) {
  versionText.textContent = 'Version installée : ' + currentVersion;
  updateNowBtn.hidden = true;
  updateNowBtn.disabled = false;
  updateNowBtn.textContent = 'Mettre à jour maintenant';
  recheckBtn.disabled = false;
  if (info.available) {
    setStatus(
      'available',
      'Mise à jour ' + info.latest + ' disponible',
      'Clique sur le bouton pour l\'installer. L\'extension et les onglets Twitch se rechargeront automatiquement.'
    );
    updateNowBtn.hidden = false;
    return;
  }
  if (info.error) {
    setStatus('error', 'Vérification impossible', String(info.error));
    return;
  }
  setStatus('ok', 'Extension à jour', 'La version installée (' + currentVersion + ') est la dernière publiée.');
}

async function refresh(force) {
  if (busy) return;
  recheckBtn.disabled = true;
  setStatus('ok', 'Vérification…', 'Recherche de la dernière version sur GitHub…');
  try {
    const info = await TCUpdater.checkForUpdate({ force: !!force, throttleMs: 60000 });
    renderUpdate(info);
    sendUpdateState(!!info.available, info.latest || '');
  } catch (err) {
    recheckBtn.disabled = false;
    updateNowBtn.hidden = true;
    setStatus('error', 'Vérification impossible', String((err && err.message) || err));
  }
}

async function applyUpdate() {
  if (busy) return;
  busy = true;
  updateNowBtn.disabled = true;
  recheckBtn.disabled = true;
  updateNowBtn.textContent = 'Mise à jour…';
  setStatus('available', 'Mise à jour en cours', 'Préparation du dossier TwitchClean…');
  try {
    const dir = await TCUpdater.prepareDirectory();
    const result = await TCUpdater.applyUpdate(dir, {
      onStatus: (status) => {
        if (status && status.message) {
          setStatus('available', 'Mise à jour en cours', status.message);
        }
      }
    });
    if (!result.updated) {
      busy = false;
      renderUpdate({ available: false, latest: result.latest || '' });
      return;
    }
    setStatus(
      'available',
      'Mise à jour ' + result.latest + ' installée',
      'Rechargement de l\'extension et des onglets Twitch…'
    );
    sendUpdateState(false, result.latest);
    // Cet onglet d'extension va être fermé par le rechargement : on le renvoie vers Twitch.
    try {
      const tab = await chrome.tabs.getCurrent();
      if (tab && tab.id != null) {
        await chrome.tabs.update(tab.id, { url: 'https://www.twitch.tv/' });
      }
    } catch {
      /* ignore */
    }
    await TCUpdater.reloadAfterUpdate();
  } catch (err) {
    busy = false;
    updateNowBtn.disabled = false;
    updateNowBtn.textContent = 'Réessayer';
    recheckBtn.disabled = false;
    setStatus('error', 'Mise à jour impossible', String((err && err.message) || err));
  }
}

updateNowBtn.addEventListener('click', applyUpdate);
recheckBtn.addEventListener('click', () => refresh(true));
refresh(true);
