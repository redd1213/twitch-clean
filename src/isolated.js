(() => {
  'use strict';

  if (window.__twabIsolated) return;
  window.__twabIsolated = true;

  const DISABLED_ATTR = 'data-twab-disabled';
  const VAFT_OFF_ATTR = 'data-twab-vaft-off';
  const STRIP_OFF_ATTR = 'data-twab-strip-off';
  const SKIP_MIDROLL_ATTR = 'data-twab-skip-midroll';
  const COUNT_ATTR = 'data-twab-count';

  let lastCount = 0;
  let root = null;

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

  async function applySettings() {
    let enabled = true;
    let aggressive = true;
    let strip = true;
    let skipMidroll = false;
    try {
      const stored = await chrome.storage.local.get({
        enabled: true,
        aggressive: true,
        strip: true,
        skipMidroll: false
      });
      enabled = stored.enabled !== false;
      aggressive = stored.aggressive !== false;
      strip = stored.strip !== false;
      skipMidroll = stored.skipMidroll === true;
    } catch {
      enabled = true;
      aggressive = true;
      strip = true;
      skipMidroll = false;
    }
    root.toggleAttribute(DISABLED_ATTR, !enabled);
    root.toggleAttribute(VAFT_OFF_ATTR, !aggressive);
    root.toggleAttribute(STRIP_OFF_ATTR, !strip);
    root.toggleAttribute(SKIP_MIDROLL_ATTR, skipMidroll);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.enabled) {
        root.toggleAttribute(DISABLED_ATTR, changes.enabled.newValue === false);
      }
      if (changes.aggressive) {
        root.toggleAttribute(VAFT_OFF_ATTR, changes.aggressive.newValue === false);
      }
      if (changes.strip) {
        root.toggleAttribute(STRIP_OFF_ATTR, changes.strip.newValue === false);
      }
      if (changes.skipMidroll) {
        root.toggleAttribute(SKIP_MIDROLL_ATTR, changes.skipMidroll.newValue === true);
      }
    });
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
