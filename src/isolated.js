(() => {
  'use strict';

  if (window.__twabIsolated) return;
  window.__twabIsolated = true;

  const DISABLED_ATTR = 'data-twab-disabled';
  const VAFT_OFF_ATTR = 'data-twab-vaft-off';
  const STRIP_OFF_ATTR = 'data-twab-strip-off';
  const SKIP_MIDROLL_ATTR = 'data-twab-skip-midroll';
  const COUNT_ATTR = 'data-twab-count';
  // Copie synchrone des reglages dans localStorage (meme origine twitch.tv) :
  // le temps que chrome.storage.local reponde, hls.js peut deja creer le worker
  // video ; sans cette copie il utiliserait les valeurs par defaut.
  const SETTINGS_CACHE_KEY = '__twab_settings_v1';

  let lastCount = 0;
  let root = null;
  let settings = { enabled: true, aggressive: true, strip: true, skipMidroll: false };

  const CSS = `
    html:not([${DISABLED_ATTR}]) [data-a-target="video-ad-countdown"],
    html:not([${DISABLED_ATTR}]) [data-test-selector="video-ad-countdown"],
    html:not([${DISABLED_ATTR}]) [data-test-selector="ad-banner-top"],
    html:not([${DISABLED_ATTR}]) .video-ad-countdown,
    html:not([${DISABLED_ATTR}]) .video-ad-countdown__text,
    html:not([${DISABLED_ATTR}]) [data-test-selector="ad-banner"],
    html:not([${DISABLED_ATTR}]) [data-a-target="ad-banner"],
    html:not([${DISABLED_ATTR}]) .video-player__ad-banner,
    html:not([${DISABLED_ATTR}]) .player-ad-overlay,
    html:not([${DISABLED_ATTR}]) .player-twitch-ad-overlay__container,
    html:not([${DISABLED_ATTR}]) .js-ad-overlay,
    html:not([${DISABLED_ATTR}]) .stream-display-ad {
      display: none !important;
    }

    #twab-pill {
      position: fixed;
      top: 14px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483647;
      display: none;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-radius: 999px;
      background: #9146ff;
      color: #fff;
      font: 600 13px/1.2 "Inter", system-ui, -apple-system, sans-serif;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
      pointer-events: none;
      user-select: none;
    }

    #twab-pill::before {
      content: "";
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #fff;
      animation: twab-pulse 1.2s ease-in-out infinite;
    }

    @keyframes twab-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.25; }
    }

    html[data-twab-ad] #twab-pill { display: flex; }
    html[${DISABLED_ATTR}] #twab-pill { display: none !important; }
  `;

  function injectStyle() {
    const style = document.createElement('style');
    style.id = 'twab-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function sendCount(n) {
    if (n === lastCount) return;
    lastCount = n;
    try {
      chrome.runtime.sendMessage({ type: 'twab:count', count: n });
    } catch {
      /* service worker may be asleep; retried on next change */
    }
  }

  function watchCount(el) {
    new MutationObserver(() => {
      const n = parseInt(el.getAttribute(COUNT_ATTR) || '0', 10) || 0;
      sendCount(n);
    }).observe(el, { attributes: true, attributeFilter: [COUNT_ATTR] });
  }

  function normalizeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: s.enabled !== false,
      aggressive: s.aggressive !== false,
      strip: s.strip !== false,
      skipMidroll: s.skipMidroll === true
    };
  }

  function readCachedSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_CACHE_KEY);
      if (!raw) return null;
      return normalizeSettings(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function writeCachedSettings(s) {
    try {
      localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(s));
    } catch {
      /* stockage page indisponible */
    }
  }

  function applyAttributes() {
    if (!root) return;
    root.toggleAttribute(DISABLED_ATTR, settings.enabled === false);
    root.toggleAttribute(VAFT_OFF_ATTR, settings.aggressive === false);
    root.toggleAttribute(STRIP_OFF_ATTR, settings.strip === false);
    root.toggleAttribute(SKIP_MIDROLL_ATTR, settings.skipMidroll === true);
  }

  async function applySettings() {
    // 1) Application synchrone du dernier etat connu (avant tout await).
    const cached = readCachedSettings();
    if (cached) {
      settings = cached;
      applyAttributes();
    }
    // 2) Puis confirmation par la source de verite chrome.storage.local.
    try {
      const stored = await chrome.storage.local.get({
        enabled: true,
        aggressive: true,
        strip: true,
        skipMidroll: false
      });
      settings = normalizeSettings(stored);
      writeCachedSettings(settings);
    } catch {
      settings = normalizeSettings(settings);
    }
    applyAttributes();

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.enabled) settings.enabled = changes.enabled.newValue !== false;
        if (changes.aggressive) settings.aggressive = changes.aggressive.newValue !== false;
        if (changes.strip) settings.strip = changes.strip.newValue !== false;
        if (changes.skipMidroll) settings.skipMidroll = changes.skipMidroll.newValue === true;
        applyAttributes();
        writeCachedSettings(settings);
      });
    } catch {
      /* ignore */
    }
  }

  function installLogCapture() {
    const buffer = [];
    let timer = null;

    function flush() {
      timer = null;
      try {
        chrome.storage.local.set({ logs: buffer.slice() });
      } catch {
        /* ignore */
      }
    }

    function push(line) {
      if (!line) return;
      let stamp = '';
      try {
        stamp = new Date().toLocaleTimeString('fr-FR', { hour12: false }) + '  ';
      } catch {
        stamp = '';
      }
      buffer.push(stamp + line);
      if (buffer.length > 60) buffer.shift();
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 250);
    }

    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin) return;
      const data = event.data;
      if (!data || data.__twab !== 'log' || typeof data.line !== 'string') return;
      push(data.line.slice(0, 500));
    });

    let extVersion = '';
    try {
      extVersion = chrome.runtime.getManifest().version;
    } catch {
      extVersion = '';
    }
    push('[Twitch Clean] content script isolé prêt' + (extVersion ? ' (v' + extVersion + ')' : ''));
  }

  function installPing() {
    try {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message && message.type === 'twab:ping') {
          sendResponse({ ok: true, href: location.href });
        }
      });
    } catch {
      /* ignore */
    }
  }

  function init(el) {
    root = el;
    injectStyle();
    watchCount(el);
    installLogCapture();
    installPing();
    applySettings();
  }

  if (document.documentElement) {
    init(document.documentElement);
  } else {
    const obs = new MutationObserver(() => {
      if (document.documentElement) {
        obs.disconnect();
        init(document.documentElement);
      }
    });
    obs.observe(document, { childList: true, subtree: true });
  }
})();
