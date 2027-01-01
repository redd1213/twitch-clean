// Mise à jour en un clic depuis GitHub Releases.
// Partagé par le popup, la page update.html et le service worker (importScripts).
// Aucune donnée n'est envoyée : seule l'API publique de GitHub est interrogée.
(function (root) {
  'use strict';

  const REPO = 'redd1213/twitch-clean';
  const ZIP_ASSET = 'twitch-clean.zip';
  const RELEASES_API = 'https://api.github.com/repos/' + REPO + '/releases/latest';
  const ZIP_FALLBACK_URL = 'https://github.com/' + REPO + '/releases/latest/download/' + ZIP_ASSET;
  const ALARM_NAME = 'twab-update-check';
  const ALARM_PERIOD_MIN = 360; // 6 h
  const CHECK_THROTTLE_MS = 60000; // popup : au plus une requête par minute
  const BG_CHECK_THROTTLE_MS = 10 * 60 * 1000; // arrière-plan : au plus une requête / 10 min
  const IDB_NAME = 'twab-updater';
  const IDB_STORE = 'handles';
  const IDB_KEY = 'twitch-clean-dir';

  // ---------- Versions ----------

  function parseVersion(value) {
    const m = String(value == null ? '' : value)
      .trim()
      .match(/^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }

  function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
  }

  function isNewer(latest, current) {
    return compareVersions(latest, current) > 0;
  }

  function parseRelease(json) {
    if (!json || typeof json !== 'object') throw new Error('Réponse GitHub invalide');
    const latest = String(json.tag_name || '')
      .replace(/^v/i, '')
      .trim();
    if (!parseVersion(latest)) throw new Error('Version de Release illisible');
    const assets = Array.isArray(json.assets) ? json.assets : [];
    // Uniquement l'asset au nom fixe : jamais un ZIP quelconque de la Release.
    const zip = assets.find((a) => a && a.name === ZIP_ASSET);
    // GitHub fournit un condensat SHA-256 pour chaque asset (format "sha256:<hex>").
    let digest = '';
    if (zip && typeof zip.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(zip.digest.trim())) {
      digest = zip.digest.trim().toLowerCase().slice(7);
    }
    return {
      latest,
      url: (zip && zip.browser_download_url) || ZIP_FALLBACK_URL,
      digest,
      publishedAt: typeof json.published_at === 'string' ? json.published_at : '',
      notes: typeof json.body === 'string' ? json.body : ''
    };
  }

  // ---------- ZIP (lecture + extraction sans dépendance) ----------

  let crcTable = null;

  function crc32(u8) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < u8.length; i++) crc = crcTable[(crc ^ u8[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  // Refuse les chemins qui sortiraient du dossier de l'extension (Zip Slip).
  function safeEntryPath(name) {
    if (typeof name !== 'string') return null;
    let p = name.replace(/\\/g, '/').trim();
    if (!p) return null;
    p = p.replace(/^\.\//, '');
    if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
    const parts = p.split('/');
    for (const part of parts) {
      if (part === '..' || part === '.') return null;
      // Caractères interdits/ambiguës sous Windows (flux NTFS, noms réservés).
      if (/[:*?"<>|]/.test(part) || /[ .]$/.test(part)) return null;
      if (!part) continue;
    }
    const clean = parts.filter(Boolean).join('/');
    return clean || null;
  }

  async function inflateRaw(comp) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('Navigateur trop ancien pour décompresser le ZIP (DecompressionStream manquant)');
    }
    const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function unzip(arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    if (u8.length < 22) throw new Error('ZIP illisible');
    let eocd = -1;
    const min = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= min; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('ZIP illisible (fin de répertoire introuvable)');
    const total = view.getUint16(eocd + 10, true);
    if (total > 500) throw new Error('ZIP suspect (trop de fichiers)');
    let off = view.getUint32(eocd + 16, true);
    const td = new TextDecoder('utf-8');
    const out = [];
    let totalSize = 0;
    for (let n = 0; n < total; n++) {
      if (off + 46 > u8.length || view.getUint32(off, true) !== 0x02014b50) {
        throw new Error('ZIP illisible (répertoire central)');
      }
      const method = view.getUint16(off + 10, true);
      const crc = view.getUint32(off + 16, true);
      const csize = view.getUint32(off + 20, true);
      const usize = view.getUint32(off + 24, true);
      const nameLen = view.getUint16(off + 28, true);
      const extraLen = view.getUint16(off + 30, true);
      const commentLen = view.getUint16(off + 32, true);
      const lho = view.getUint32(off + 42, true);
      const rawName = td.decode(u8.subarray(off + 46, off + 46 + nameLen));
      off += 46 + nameLen + extraLen + commentLen;

      if (rawName.endsWith('/') || rawName.endsWith('\\')) continue;
      if (lho + 30 > u8.length) throw new Error('ZIP illisible (en-tête local)');
      const localNameLen = view.getUint16(lho + 26, true);
      const localExtraLen = view.getUint16(lho + 28, true);
      const dataStart = lho + 30 + localNameLen + localExtraLen;
      if (dataStart + csize > u8.length) throw new Error('ZIP illisible (données tronquées)');
      if (usize > 20 * 1024 * 1024) throw new Error('ZIP suspect (fichier trop volumineux)');
      totalSize += usize;
      if (totalSize > 60 * 1024 * 1024) throw new Error('ZIP suspect (taille totale trop importante)');

      const path = safeEntryPath(rawName);
      if (!path) throw new Error('ZIP refusé (chemin invalide : ' + rawName + ')');

      const comp = u8.subarray(dataStart, dataStart + csize);
      let data;
      if (method === 0) data = comp.slice();
      else if (method === 8) data = await inflateRaw(comp);
      else throw new Error('ZIP : compression non supportée (' + method + ')');

      if (data.length !== usize) throw new Error('ZIP corrompu (' + path + ')');
      if (crc32(data) !== crc) throw new Error('ZIP corrompu (CRC ' + path + ')');
      out.push({ path, data });
    }
    return out;
  }

  // ---------- Dossier de destination (File System Access) ----------

  function openIdb() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          try {
            req.result.createObjectStore(IDB_STORE);
          } catch {
            /* déjà créé */
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function loadDirHandle() {
    const db = await openIdb();
    if (!db) return null;
    try {
      return await new Promise((resolve) => {
        const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } finally {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    }
  }

  async function saveDirHandle(handle) {
    const db = await openIdb();
    if (!db) return;
    try {
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(handle, IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } finally {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    }
  }

  async function validateDir(handle) {
    try {
      const fh = await handle.getFileHandle('manifest.json');
      const file = await fh.getFile();
      const json = JSON.parse(await file.text());
      return (
        json &&
        json.manifest_version === 3 &&
        typeof json.name === 'string' &&
        json.name.indexOf('Twitch Clean') !== -1
      );
    } catch {
      return false;
    }
  }

  // À appeler directement depuis le clic (geste utilisateur requis par le navigateur).
  // Première fois : ouvre le sélecteur de dossier ; ensuite : réutilise le dossier mémorisé.
  async function prepareDirectory() {
    if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
      throw new Error(
        "Mise à jour en un clic non supportée par ce navigateur. Utilise le ZIP manuel de la Release."
      );
    }
    let handle = await loadDirHandle();
    if (handle) {
      try {
        let perm = await handle.queryPermission({ mode: 'readwrite' });
        if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
        if (perm !== 'granted') handle = null;
      } catch {
        handle = null;
      }
      if (handle && !(await validateDir(handle))) handle = null;
    }
    if (!handle) {
      try {
        handle = await window.showDirectoryPicker({ id: 'twitch-clean', mode: 'readwrite' });
      } catch (err) {
        if (err && err.name === 'AbortError') throw new Error('Choix du dossier annulé.');
        throw err;
      }
      if (!(await validateDir(handle))) {
        throw new Error(
          'Dossier incorrect : choisis le dossier TwitchClean (celui qui contient manifest.json).'
        );
      }
      await saveDirHandle(handle);
    }
    return handle;
  }

  // ---------- Vérification de version ----------

  function finishState(state, current, cached) {
    return Object.assign({}, state || {}, {
      current,
      available: isNewer(state && state.latest, current),
      cached: !!cached
    });
  }

  async function fetchLatest() {
    const res = await fetch(RELEASES_API, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!res.ok) throw new Error('GitHub HTTP ' + res.status);
    return parseRelease(await res.json());
  }

  async function checkForUpdate(options) {
    const opts = options || {};
    const force = opts.force === true;
    const throttleMs = opts.throttleMs === undefined ? CHECK_THROTTLE_MS : opts.throttleMs;
    const current = chrome.runtime.getManifest().version;
    let state = null;
    try {
      const stored = await chrome.storage.local.get({ updateState: null });
      state = stored.updateState || null;
    } catch {
      state = null;
    }
    const now = Date.now();
    if (!force && state && typeof state.checkedAt === 'number' && now - state.checkedAt < throttleMs) {
      return finishState(state, current, true);
    }
    try {
      const info = await fetchLatest();
      const next = {
        latest: info.latest,
        url: info.url,
        digest: info.digest || '',
        checkedAt: Date.now(),
        publishedAt: info.publishedAt,
        error: null
      };
      try {
        await chrome.storage.local.set({ updateState: next });
      } catch {
        /* stockage indisponible : on renvoie quand même le résultat */
      }
      return finishState(next, current, false);
    } catch (err) {
      const next = Object.assign({}, state || {}, {
        checkedAt: Date.now(),
        error: String((err && err.message) || err)
      });
      try {
        await chrome.storage.local.set({ updateState: next });
      } catch {
        /* ignore */
      }
      return finishState(next, current, false);
    }
  }

  // ---------- Application de la mise à jour ----------

  async function applyUpdate(dirHandle, options) {
    const opts = options || {};
    const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : function () {};
    const info = await checkForUpdate({ force: true, throttleMs: 0 });
    // L'erreur doit etre testee AVANT "pas de mise a jour" : sinon une panne
    // reseau ressemble a une extension deja a jour.
    if (info.error) throw new Error(info.error);
    if (!info.available) return { updated: false, reason: 'up-to-date', latest: info.latest || '' };
    if (!dirHandle) throw new Error('Dossier de destination manquant');

    onStatus({ step: 'download', message: 'Téléchargement de la version ' + info.latest + '…' });
    let res;
    try {
      res = await fetch(info.url, { cache: 'no-store' });
    } catch {
      res = null;
    }
    if (!res || !res.ok) {
      // Le lien de la Release peut être momentanément indisponible : on tente le lien fixe.
      res = await fetch(ZIP_FALLBACK_URL, { cache: 'no-store' });
    }
    if (!res.ok) throw new Error('Téléchargement impossible (HTTP ' + res.status + ')');
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 1000) throw new Error('ZIP téléchargé invalide');

    // Empreinte SHA-256 de l'asset fournie par GitHub : refuse un ZIP altere
    // (telechargement corrompu, miroir, redirection inattendue).
    if (info.digest) {
      let hex = '';
      try {
        const hash = await crypto.subtle.digest('SHA-256', buf);
        hex = Array.from(new Uint8Array(hash))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      } catch {
        hex = '';
      }
      if (hex.toLowerCase() !== String(info.digest).toLowerCase()) {
        throw new Error('ZIP téléchargé corrompu (empreinte SHA-256 différente)');
      }
    }

    onStatus({ step: 'extract', message: 'Extraction du ZIP…' });
    const entries = await unzip(buf);
    const manifestEntry = entries.find((e) => e.path === 'manifest.json');
    if (!manifestEntry) throw new Error('ZIP sans manifest.json');
    let zipManifest;
    try {
      zipManifest = JSON.parse(new TextDecoder('utf-8').decode(manifestEntry.data));
    } catch {
      throw new Error('manifest.json du ZIP illisible');
    }
    if (
      !zipManifest ||
      zipManifest.manifest_version !== 3 ||
      typeof zipManifest.name !== 'string' ||
      zipManifest.name.indexOf('Twitch Clean') === -1
    ) {
      throw new Error('Le ZIP téléchargé ne correspond pas à Twitch Clean');
    }
    if (String(zipManifest.version || '') !== String(info.latest || '')) {
      throw new Error(
        'Version du ZIP (' + zipManifest.version + ') différente de la Release (' + info.latest + ')'
      );
    }

    // On n'écrit que les fichiers de l'extension (jamais de .bat/.ps1 ni de fichier inconnu).
    const allowedRoot = /^(manifest\.json|INSTALL\.txt|src\/.+|rules\/.+|icons\/.+)$/;
    const files = entries.filter((e) => allowedRoot.test(e.path));
    if (!files.some((e) => e.path === 'src/hls.js')) {
      throw new Error('ZIP incomplet (src/hls.js manquant)');
    }
    // manifest.json en dernier : si l'écriture est interrompue, l'extension ne se
    // recharge pas sur un mélange d'anciens et de nouveaux fichiers.
    files.sort((a, b) => {
      const am = a.path === 'manifest.json' ? 1 : 0;
      const bm = b.path === 'manifest.json' ? 1 : 0;
      return am - bm;
    });

    onStatus({ step: 'write', message: 'Écriture de ' + files.length + ' fichiers dans le dossier…' });
    // Sauvegarde de l'ancien contenu avant ecriture : en cas d'echec au milieu
    // (disque plein, permission retiree), on remet les fichiers d'origine.
    const backups = [];
    let writeError = null;
    try {
      for (const entry of files) {
        const parts = entry.path.split('/').filter(Boolean);
        let dir = dirHandle;
        for (let i = 0; i < parts.length - 1; i++) {
          dir = await dir.getDirectoryHandle(parts[i], { create: true });
        }
        const name = parts[parts.length - 1];
        let oldData = null;
        try {
          const existing = await dir.getFileHandle(name);
          const file = await existing.getFile();
          oldData = new Uint8Array(await file.arrayBuffer());
        } catch {
          oldData = null; // nouveau fichier
        }
        backups.push({ dir, name, oldData });
        const fh = await dir.getFileHandle(name, { create: true });
        const writable = await fh.createWritable();
        await writable.write(new Blob([entry.data]));
        await writable.close();
      }
    } catch (err) {
      writeError = err;
    }
    if (writeError) {
      // Rollback au mieux : on restaure en ordre inverse ce qui a ete ecrit.
      for (let i = backups.length - 1; i >= 0; i--) {
        const b = backups[i];
        try {
          if (b.oldData) {
            const fh = await b.dir.getFileHandle(b.name, { create: true });
            const w = await fh.createWritable();
            await w.write(new Blob([b.oldData]));
            await w.close();
          } else if (typeof b.dir.removeEntry === 'function') {
            await b.dir.removeEntry(b.name);
          }
        } catch {
          /* restauration impossible : on continue les autres fichiers */
        }
      }
      throw writeError;
    }

    try {
      await chrome.storage.local.set({
        updateState: {
          latest: info.latest,
          url: info.url,
          digest: info.digest || '',
          checkedAt: Date.now(),
          error: null
        }
      });
    } catch {
      /* ignore */
    }
    onStatus({ step: 'done', message: 'Mise à jour ' + info.latest + ' installée. Rechargement de l\'extension…' });
    return { updated: true, latest: info.latest, files: files.length };
  }

  async function reloadAfterUpdate() {
    try {
      await chrome.storage.local.set({ reloadTwitchTabs: true });
    } catch {
      /* ignore */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    chrome.runtime.reload();
  }

  root.TCUpdater = {
    REPO,
    ZIP_ASSET,
    RELEASES_API,
    ZIP_FALLBACK_URL,
    ALARM_NAME,
    ALARM_PERIOD_MIN,
    CHECK_THROTTLE_MS,
    BG_CHECK_THROTTLE_MS,
    parseVersion,
    compareVersions,
    isNewer,
    parseRelease,
    safeEntryPath,
    crc32,
    unzip,
    validateDir,
    prepareDirectory,
    checkForUpdate,
    applyUpdate,
    reloadAfterUpdate
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
