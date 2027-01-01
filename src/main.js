(() => {
  'use strict';

  if (window.__twabInstalled) return;
  window.__twabInstalled = true;

  const DISABLED_ATTR = 'data-twab-disabled';
  const AD_ATTR = 'data-twab-ad';
  const COUNT_ATTR = 'data-twab-count';
  const STRIP_UNTIL_ATTR = 'data-twab-strip-until';

  let root = null;

  const AD_SELECTORS = [
    '[data-a-target="video-ad-countdown"]',
    '[data-test-selector="video-ad-countdown"]',
    '[data-test-selector="ad-banner-top"]',
    '.video-ad-countdown',
    '.video-ad-countdown__text',
    '[data-a-target="video-ad-label"]',
    '[data-test-selector="ad-banner"]',
    '[data-a-target="ad-banner"]',
    '.video-player__ad-banner',
    '.stream-display-ad',
    '.player-ad-overlay',
    '.player-twitch-ad-overlay__container',
    '.js-ad-overlay',
    '.channel-root__player--ads'
  ].join(',');

  let adCount = 0;
  let inAd = false;
  let pill = null;
  const savedAudio = new Map();

  const isEnabled = () => !!root && !root.hasAttribute(DISABLED_ATTR);

  function playerVideos() {
    const player = document.querySelector('[data-a-target="video-player"]');
    const scoped = player ? Array.from(player.querySelectorAll('video')) : [];
    return scoped.length ? scoped : Array.from(document.querySelectorAll('video'));
  }

  function stripRemaining() {
    if (!root) return 0;
    const raw = root.getAttribute(STRIP_UNTIL_ATTR);
    if (!raw) return 0;
    const ms = parseInt(raw, 10) - Date.now();
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  function ensurePill() {
    if (!document.body) return;
    if (!pill || !pill.isConnected) {
      pill = document.createElement('div');
      pill.id = 'twab-pill';
      document.body.appendChild(pill);
    }
    const left = stripRemaining();
    const text = left > 0 ? 'Publicité neutralisée — reprise dans ' + left + ' s' : 'Publicité — son coupé';
    if (pill.textContent !== text) pill.textContent = text;
  }

  function adIsPlaying() {
    if (document.querySelector(AD_SELECTORS)) return true;

    // Certaines variantes n'exposent qu'un compteur textuel dans le lecteur.
    const player = document.querySelector('[data-a-target="video-player"]');
    if (!player) return false;
    return Array.from(player.querySelectorAll('span, div')).some((el) => {
      if (el.childElementCount !== 0) return false;
      const text = (el.textContent || '').trim().toLowerCase();
      return text === 'publicité' || text === 'advertisement' || text === 'pub';
    });
  }

  function enterAd() {
    inAd = true;
    adCount += 1;
    if (root) {
      root.setAttribute(AD_ATTR, '');
      root.setAttribute(COUNT_ATTR, String(adCount));
    }

    for (const video of playerVideos()) {
      if (savedAudio.has(video)) continue;
      savedAudio.set(video, { muted: video.muted, volume: video.volume });
      video.muted = true;
    }
    ensurePill();
  }

  function exitAd() {
    inAd = false;
    if (root) root.removeAttribute(AD_ATTR);

    for (const [video, state] of savedAudio) {
      try {
        video.muted = state.muted;
        video.volume = state.volume;
      } catch {
        /* element detached */
      }
    }
    savedAudio.clear();
  }

  function tick() {
    if (!isEnabled()) {
      if (inAd) exitAd();
      if (pill && pill.isConnected) pill.remove();
      return;
    }

    const playingAd = stripRemaining() > 0 || adIsPlaying();
    if (playingAd && !inAd) enterAd();
    else if (!playingAd && inAd) exitAd();

    if (inAd) {
      // Le lecteur peut remplacer la balise <video> pendant la pub.
      for (const video of playerVideos()) {
        if (!savedAudio.has(video)) {
          savedAudio.set(video, { muted: video.muted, volume: video.volume });
          video.muted = true;
        }
      }
      ensurePill();
    }
  }

  function start(rootEl) {
    root = rootEl;
    try {
      window.postMessage({ __twab: 'log', line: '[Twitch Clean] main.js actif (détection pub)' }, location.origin);
    } catch {
      /* ignore */
    }

    setInterval(tick, 700);
    tick();

    const bodyObserver = new MutationObserver(() => {
      if (!document.body) return;
      bodyObserver.disconnect();
      if (inAd) ensurePill();
    });
    bodyObserver.observe(document, { childList: true, subtree: true });
  }

  if (document.documentElement) {
    start(document.documentElement);
  } else {
    // document_start : le <html> peut ne pas encore exister.
    const rootObserver = new MutationObserver(() => {
      if (document.documentElement) {
        rootObserver.disconnect();
        start(document.documentElement);
      }
    });
    rootObserver.observe(document, { childList: true, subtree: true });
  }
})();
