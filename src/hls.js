/**
 * Contournement SSAI expérimental (inspiré de TwitchAdSolutions / TTV-AB "vaft").
 *
 * Twitch charge les playlists HLS dans un Web Worker, mais certaines versions
 * les récupèrent sur le thread principal. On installe donc le même moteur dans
 * les deux contextes :
 *   - page : hook de window.fetch (capture du hash GQL + playlists)
 *   - worker : window.Worker remplacé, code injecté dans le worker vidéo
 *
 * Le moteur détecte les marqueurs de pub dans le manifeste M3U8 et substitue
 * une playlist "propre" obtenue avec un autre type de lecteur.
 *
 * En cas d'échec, la playlist d'origine est renvoyée telle quelle.
 */
(() => {
  'use strict';

  if (window.__twabHlsInstalled) return;
  window.__twabHlsInstalled = true;

  const VAFT_OFF_ATTR = 'data-twab-vaft-off';

  const CFG = {
    clientId: 'kimne78kx3ncx6brgo4mv6wki5h1ko',
    hashFallback: 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9',
    // Types de lecteur interroges en parallele. Les types "source" recemment
    // observes (channel_home_live, dashboard, site-ios, frontpage) sont souvent
    // propres quand "site" et les autres ont deja un pre-roll/mid-roll.
    playerTypes: [
      'channel_home_live',
      'dashboard',
      'site',
      'site-ios',
      'frontpage',
      'popout',
      'embed',
      'mobile_web',
      'autoplay',
      'picture-by-picture'
    ],
    // Budget maximal consacre a la recherche d'une source propre, pour ne
    // jamais bloquer le demarrage du flux plus de ~2,5 s.
    maxBackupMs: 2500,
    // Delai avant de relancer une recherche de session propre pendant une pub
    // (1 s : le lecteur redemande la playlist toutes les ~2 s, on retente donc
    // a chaque poll pour basculer des qu'une session propre existe).
    retryCooldownMs: 1000,
    // Attente maximale d'une source propre sur un poll avant de servir le
    // repli : la recherche continue en arriere-plan et le poll suivant prend
    // la session propre si elle est trouvee (evite de bloquer chaque poll 2,5 s).
    backupSoftMs: 800,
    // Anti-matraquage pendant un pod ou toutes les sessions sont pub : apres
    // le 1er echec complet (tous les types testes), les tentatives suivantes
    // n'interrogent qu'un sous-ensemble de ces types, en rotation, et l'attente
    // entre deux tentatives augmente : 1 s, 2 s, puis 3 s maximum.
    retryPlayerTypes: [
      'site',
      'popout',
      'embed',
      'dashboard',
      'channel_home_live',
      'frontpage'
    ],
    retryTypeCount: 4,
    retryMaxCooldownMs: 3000,
    // Mode experimental "sauter le mid-roll" : quand la playlist contient un
    // bloc de segments pub suivi de segments live, on retire le bloc pub et on
    // augmente MEDIA-SEQUENCE (comme Twitch le fait plus tard). Activable via
    // le popup (attribut data-twab-skip-midroll).
    skipMidrollAds: false,

    // Substitution des le manifeste racine (encodings). Le lecteur ne voit
    // alors qu'une seule session (la propre) : plus de melange de variantes
    // entre deux sessions, qui provoquait l'erreur 4000 du lecteur.
    encodingsSubstitution: true,
    maxEncodingsMs: 3000,

    // Substitution au niveau de la variante (repli, notamment pendant un
    // mid-roll : une session fraiche n'a pas la pub mid-roll de la session
    // courante). La resolution ET le codec doivent correspondre pour eviter
    // les erreurs de decodage 3000/4000.
    variantSubstitution: true,

    // Remplacement des segments publicitaires par un filler muet/noir
    // (methode "strip" de TwitchAdSolutions). Ne s'active que si aucune
    // source propre n'existe. Desactivable via l'attribut data-twab-strip-off.
    stripAds: true,
    adSegmentTtl: 300000,
    adFillerB64: 'AAAAKGZ0eXBtcDQyAAAAAWlzb21tcDQyZGFzaGF2YzFpc282aGxzZgAABEltb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAYagAAAAAAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAABqHRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAURtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAALuAAAAAAFXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAADvbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAACzc3RibAAAAGdzdHNkAAAAAAAAAAEAAABXbXA0YQAAAAAAAAABAAAAAAAAAAAAAgAQAAAAALuAAAAAAAAzZXNkcwAAAAADgICAIgABAASAgIAUQBUAAAAAAAAAAAAAAAWAgIACEZAGgICAAQIAAAAQc3R0cwAAAAAAAAAAAAAAEHN0c2MAAAAAAAAAAAAAABRzdHN6AAAAAAAAAAAAAAAAAAAAEHN0Y28AAAAAAAAAAAAAAeV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAoAAAAFoAAAAAAGBbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAA9CQAAAAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABLG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAOxzdGJsAAAAoHN0c2QAAAAAAAAAAQAAAJBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAoABaABIAAAASAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAOmF2Y0MBTUAe/+EAI2dNQB6WUoFAX/LgLUBAQFAAAD6AAA6mDgAAHoQAA9CW7y4KAQAEaOuPIAAAABBzdHRzAAAAAAAAAAAAAAAQc3RzYwAAAAAAAAAAAAAAFHN0c3oAAAAAAAAAAAAAAAAAAAAQc3RjbwAAAAAAAAAAAAAASG12ZXgAAAAgdHJleAAAAAAAAAABAAAAAQAAAC4AAAAAAoAAAAAAACB0cmV4AAAAAAAAAAIAAAABAACCNQAAAAACQAAA',

    adSignifiers: [
      'stitched-ad',
      'stitched',
      'twitch-stitched',
      'EXT-X-CUE-OUT',
      'EXT-X-DATERANGE:CLASS="twitch-maf-ad"',
      'EXT-X-DATERANGE:CLASS="twitch-trigger"'
    ]
  };

  const LOG = (...args) => {
    const line =
      '[Twitch Clean] ' +
      args
        .map((value) => {
          if (typeof value === 'string') return value;
          try {
            return JSON.stringify(value);
          } catch {
            return String(value);
          }
        })
        .join(' ');
    try {
      console.log(line);
    } catch {
      /* ignore */
    }
    try {
      window.postMessage({ __twab: 'log', line }, location.origin);
    } catch {
      /* ignore */
    }
  };

  /* ================================================================== */
  /* MOTEUR AUTONOME (sérialisé dans le worker)                          */
  /* ================================================================== */
  function createEngine(cfg, deps) {
    'use strict';

    const streams = Object.create(null);
    const variantIndex = Object.create(null);
    const sourceCache = Object.create(null);
    const encodingsCache = Object.create(null);
    const failCache = Object.create(null);
    const pendingSearch = Object.create(null);
    const log = deps.log || function () {};

    // Segments publicitaires identifies dans les playlists (methode "strip").
    const adSegments = new Map();
    const stripLogAt = Object.create(null);
    const skipLogAt = Object.create(null);
    const detectLogAt = Object.create(null);
    const retryFailures = Object.create(null);
    const backupLogAt = Object.create(null);
    let fillerBytes = null;

    function parseAttributes(str) {
      const out = {};
      const re = /([^=,]+)=("[^"]*"|[^,]*)/g;
      let m;
      while ((m = re.exec(str)) !== null) {
        let value = m[2];
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        out[m[1].trim()] = value;
      }
      return out;
    }

    function hasAds(text) {
      // Twitch suffixe chaque segment de direct par ",live" ; un segment pub
      // porte un titre publicitaire (Amazon|..., DCM|..., nombre...). Les
      // marqueurs DATERANGE (twitch-stitched-ad, twitch-trigger...) peuvent
      // rester ~30 s apres la fin d'une pub sur une playlist 100 % live : ils
      // ne suffisent donc pas a classer la playlist comme publicitaire.
      const lines = text.split(/\r?\n/);
      let segments = 0;
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].startsWith('#EXTINF')) continue;
        segments++;
        if (!lines[i].includes(',live')) return true;
      }
      if (segments === 0) {
        for (let i = 0; i < cfg.adSignifiers.length; i++) {
          if (text.indexOf(cfg.adSignifiers[i]) !== -1) return true;
        }
      }
      return false;
    }

    // Type de coupure annonce par Twitch. Pendant un MIDROLL, toutes les
    // sessions du stream sont publicitaires : chercher une autre session est
    // inutile. Pendant un PREROLL, une session fraiche peut etre propre.
    function adRollKind(text) {
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].indexOf('stitched-ad') === -1) continue;
        if (/"MIDROLL"|"midroll"/.test(lines[i]) || lines[i].indexOf('MIDROLL') !== -1) {
          return 'midroll';
        }
        if (/"PREROLL"|"preroll"/.test(lines[i]) || lines[i].indexOf('PREROLL') !== -1) {
          return 'preroll';
        }
      }
      return 'unknown';
    }

    /* ------------------------------------------------------------------ */
    /* METHODE "STRIP" : remplacer les segments pub par un filler muet.   */
    /* Twitch marque les segments de contenu par ",live" dans #EXTINF ;    */
    /* les segments publicitaires n'ont pas ce suffixe.                    */
    /* ------------------------------------------------------------------ */

    function resolveSegment(raw, base) {
      try {
        return new URL(raw, base).toString();
      } catch {
        return raw;
      }
    }

    function stripPlaylist(url, text) {
      const lines = text.replace(/\r/g, '').split('\n');
      let stripped = 0;
      let duration = 0;

      for (let i = 0; i < lines.length; i++) {
        if (lines[i].indexOf('stitched-ad') !== -1) {
          const m =
            lines[i].match(/X-TV-TWITCH-AD-POD-FILLED-DURATION="([\d.]+)"/) ||
            lines[i].match(/(?:^|,)DURATION=([\d.]+)/);
          if (m) duration = parseFloat(m[1]) || 0;
        }
      }

      for (let i = 0; i < lines.length - 1; i++) {
        if (lines[i].startsWith('#EXTINF') && !lines[i].includes(',live')) {
          const raw = lines[i + 1].trim();
          if (raw && !raw.startsWith('#')) {
            adSegments.set(resolveSegment(raw, url), Date.now());
            adSegments.set(raw, Date.now());
            stripped++;
          }
        }
      }

      if (stripped === 0 && text.indexOf('stitched-ad') === -1) {
        return { text, stripped: 0, duration };
      }

      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('#EXT-X-TWITCH-PREFETCH:')) {
          lines[i] = '';
          continue;
        }
        lines[i] = lines[i]
          .replace(/(X-TV-TWITCH-AD-URL=")[^"]*(")/g, '$1https://twitch.tv$2')
          .replace(/(X-TV-TWITCH-AD-CLICK-TRACKING-URL=")[^"]*(")/g, '$1https://twitch.tv$2');
      }

      const now = Date.now();
      const ttl = cfg.adSegmentTtl || 300000;
      adSegments.forEach((at, key) => {
        if (now - at > ttl) adSegments.delete(key);
      });

      return { text: lines.join('\n'), stripped, duration };
    }

    function isAdSegment(url) {
      if (typeof url !== 'string') return false;
      const at = adSegments.get(url) || adSegments.get(url.split('?')[0]);
      return !!at && Date.now() - at < (cfg.adSegmentTtl || 300000);
    }

    function adFiller() {
      if (!fillerBytes) {
        try {
          const bin = atob(cfg.adFillerB64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          fillerBytes = bytes;
        } catch {
          return null;
        }
      }
      return new Response(fillerBytes, {
        status: 200,
        headers: { 'content-type': 'video/mp4' }
      });
    }

    function absolute(url) {
      try {
        return new URL(url, 'https://usher.ttvnw.net').toString();
      } catch {
        return url;
      }
    }

    function processEncodings(channel, text) {
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length - 1; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const attrs = parseAttributes(lines[i].slice(lines[i].indexOf(':') + 1));
        if (!attrs.RESOLUTION) continue;
        const url = absolute(lines[i + 1].trim());
        if (!url) continue;
        const info = {
          channel,
          resolution: attrs.RESOLUTION,
          frameRate: attrs['FRAME-RATE'] || '',
          codecs: attrs.CODECS || '',
          at: Date.now()
        };
        variantIndex[url] = info;
        variantIndex[url.split('?')[0]] = info;
      }
    }

    // Purge les index de chaines quittee (navigation SPA Twitch) pour borner
    // la memoire du content script sur une longue session.
    function pruneCaches() {
      const now = Date.now();
      const maxAge = 1800000;
      for (const key in variantIndex) {
        const info = variantIndex[key];
        if (!info || now - (info.at || 0) > maxAge) delete variantIndex[key];
      }
      for (const key in streams) {
        const entry = streams[key];
        if (!entry || now - (entry.at || 0) > maxAge) delete streams[key];
      }
      if (adSegments.size > 400) {
        const ttl = cfg.adSegmentTtl || 300000;
        adSegments.forEach((at, key) => {
          if (now - at > ttl) adSegments.delete(key);
        });
      }
    }

    function findVariant(encodings, target, strict) {
      const lines = encodings.split(/\r?\n/);
      const [tw, th] = String(target.resolution).split('x').map(Number);
      const targetArea = (tw || 0) * (th || 0);
      let best = null;
      let bestDiff = Infinity;

      for (let i = 0; i < lines.length - 1; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const attrs = parseAttributes(lines[i].slice(lines[i].indexOf(':') + 1));
        if (!attrs.RESOLUTION) continue;
        if (strict && attrs.RESOLUTION !== target.resolution) continue;
        // En correspondance exacte, un codec different (H.264 <-> HEVC) provoque
        // une erreur de decodage en plein flux : on l'exclut au lieu de le penaliser.
        if (strict && target.codecs && attrs.CODECS && attrs.CODECS !== target.codecs) continue;
        const [w, h] = String(attrs.RESOLUTION).split('x').map(Number);
        const diff = Math.abs((w || 0) * (h || 0) - targetArea);
        const sameRate = target.frameRate && attrs['FRAME-RATE'] === target.frameRate ? -1 : 0;
        // Meme codec prioritaire : un changement H.264 <-> HEVC en plein flux
        // provoque une erreur de decodage.
        const codecPenalty =
          target.codecs && attrs.CODECS && attrs.CODECS !== target.codecs ? 1000000 : 0;
        const score = diff + sameRate + codecPenalty;
        if (score < bestDiff) {
          bestDiff = score;
          best = absolute(lines[i + 1].trim());
        }
      }
      return best;
    }

    function buildUsherUrl(channel, stream, token) {
      const usher = new URL(
        'https://usher.ttvnw.net/api/' +
          (stream.apiV2 ? 'v2/' : '') +
          'channel/hls/' +
          channel +
          '.m3u8'
      );
      if (stream.usherParams) {
        const params = new URLSearchParams(stream.usherParams);
        params.forEach((value, key) => {
          if (key !== 'sig' && key !== 'token') usher.searchParams.set(key, value);
        });
      }
      usher.searchParams.set('sig', token.signature);
      usher.searchParams.set('token', token.value);
      return usher.toString();
    }

    async function requestToken(channel, playerType) {
      let tokenResult = await deps.gql(channel, playerType, true);
      if (!tokenResult || tokenResult.status !== 200) {
        tokenResult = await deps.gql(channel, playerType, false);
      }
      if (!tokenResult || tokenResult.status !== 200) return null;
      try {
        const payload = JSON.parse(tokenResult.body);
        const token = payload && payload.data && payload.data.streamPlaybackAccessToken;
        if (!token || !token.value || !token.signature) return null;
        return token;
      } catch {
        return null;
      }
    }

    // Hauteur maximale (en pixels) proposee par un manifeste racine.
    function maxResolutionHeight(encodings) {
      if (!encodings) return 0;
      let best = 0;
      const lines = encodings.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const attrs = parseAttributes(lines[i].slice(lines[i].indexOf(':') + 1));
        const m = /^(\d+)x(\d+)$/.exec(attrs.RESOLUTION || '');
        if (!m) continue;
        const h = Number(m[2]);
        if (h > best) best = h;
      }
      return best;
    }

    // Choisit la variante la plus haute (avec resolution) pour verifier
    // qu'une session est reellement propre avant de la donner au lecteur.
    function probeVariant(encodings) {
      const lines = encodings.split(/\r?\n/);
      let best = null;
      let bestBw = -1;
      for (let i = 0; i < lines.length - 1; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const attrs = parseAttributes(lines[i].slice(lines[i].indexOf(':') + 1));
        if (!attrs.RESOLUTION) continue;
        const bw = Number(attrs.BANDWIDTH) || 0;
        if (bw > bestBw) {
          bestBw = bw;
          best = absolute(lines[i + 1].trim());
        }
      }
      return best;
    }

    // Attend au plus `ms` une promesse ; renvoie null en cas de depassement.
    function withTimeout(promise, ms) {
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, ms);
        promise.then(
          (value) => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(value);
            }
          },
          () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(null);
            }
          }
        );
      });
    }

    // Renvoie la premiere reponse non nulle (donc la session propre la plus
    // rapide), sans attendre les autres tentatives.
    function firstClean(promises) {
      return new Promise((resolve) => {
        let done = false;
        let pending = promises.length;
        if (!pending) {
          resolve(null);
          return;
        }
        promises.forEach((promise) => {
          promise.then((value) => {
            pending--;
            if (done) return;
            if (value) {
              done = true;
              resolve(value);
            } else if (pending === 0) {
              done = true;
              resolve(null);
            }
          });
        });
      });
    }

    async function tryCleanEncodings(channel, stream, playerType, originalTextPromise, stats) {
      try {
        const token = await requestToken(channel, playerType);
        if (!token) return null;
        const response = await deps.fetch(buildUsherUrl(channel, stream, token));
        if (response.status !== 200) return null;
        const text = await response.text();
        if (!text || text.indexOf('#EXTM3U') === -1 || text.indexOf('#EXT-X-STREAM-INF') === -1) {
          return null;
        }

        // Certains playerTypes (autoplay, picture-by-picture) ne servent que
        // du 360p/160p. D'autres sessions fraiches plafonnent a 1080p quand la
        // session d'origine est en 1440p. On refuse les sessions bridees en
        // basse qualite, mais on accepte une session >= 720p (ou >= qualite
        // d'origine si le flux est plus petit).
        const originalText = originalTextPromise ? await originalTextPromise : null;
        const originalHeight = maxResolutionHeight(originalText);
        const minHeight = originalHeight > 0 ? Math.min(originalHeight, 720) : 0;
        const height = maxResolutionHeight(text);
        // Session bridee (360p) : signalee "low", elle ne sera utilisee qu'en
        // dernier recours si aucune session propre >= minHeight n'est trouvee.
        const low = minHeight > 0 && height < minHeight;
        if (low) {
          log(playerType + ' : qualite insuffisante (' + height + 'p, minimum ' + minHeight + 'p)');
        }

        // Le manifeste racine ne contient jamais de pub : ce sont les variantes
        // qui en portent. On verifie donc une variante avant d'adopter cette
        // session, sinon on remplacerait juste le manifeste sans rien retirer.
        const probeUrl = probeVariant(text);
        if (probeUrl) {
          const probeResponse = await deps.fetch(probeUrl);
          if (probeResponse.status !== 200) return null;
          const probeText = await probeResponse.text();
          if (hasAds(probeText)) {
            // Pas de log par type : le bilan de la vague est logue une fois.
            if (stats) stats.ads++;
            return null;
          }
        }

        return { text, playerType, height, low };
      } catch (err) {
        log('encodings ' + playerType + ' : erreur ' + (err && err.message));
        return null;
      }
    }

    // Les types de lecteur sont interroges en parallele : des qu'une session
    // propre repond, on l'utilise (au lieu d'attendre la somme des tentatives).
    async function getCleanEncodings(channel, stream, originalTextPromise) {
      // Un manifeste racine propre est reutilise pendant 2 min : le lecteur
      // redemande parfois les encodings au demarrage (retry/plusieurs workers).
      // Sans cache, un 2e appel pouvait retomber sur une session publicitaire
      // et relancer le chargement en boucle (ecran noir permanent).
      const cached = encodingsCache[channel];
      if (cached) {
        // La session de secours (publicitaire) n'est gardee que quelques
        // secondes : Twitch peut redevenir propre entre deux demandes racine,
        // on veut donc retenter vite au lieu de rester bloque 2 min dessus.
        const ttl =
          cached.clean === false
            ? cfg.fallbackCacheMs === undefined
              ? 5000
              : cfg.fallbackCacheMs
            : cfg.encodingsCacheMs || 120000;
        if (Date.now() - cached.at < ttl) {
          if (cached.clean === false) {
            log('session de secours reutilisee (cache)');
            return { text: cached.text, playerType: cached.playerType, clean: false };
          }
          log('encodings propres via ' + cached.playerType + ' (cache)');
          return { text: cached.text, playerType: cached.playerType };
        }
      }
      const started = Date.now();
      const budget = cfg.maxEncodingsMs || 3000;
      let clean = null;
      let bestLow = null;
      let waves = 0;
      const maxWaves = cfg.maxSearchWaves || 2;
      // Chaque vague interroge tous les types de lecteur en parallele. Si
      // aucune session n'est propre (pre-roll servi a tout le monde a cet
      // instant), on retente une vague tant que le budget le permet.
      while (waves < maxWaves) {
        waves++;
        const remaining = Math.max(300, budget - (Date.now() - started));
        const waveStats = { ads: 0 };
        const result = await new Promise((resolve) => {
          const promises = cfg.playerTypes.map((playerType) =>
            withTimeout(
              tryCleanEncodings(channel, stream, playerType, originalTextPromise, waveStats),
              remaining
            )
          );
          let pending = promises.length;
          let done = false;
          let roundLow = null;
          const finish = (value) => {
            if (done) return;
            done = true;
            resolve(value);
          };
          if (!pending) {
            finish(null);
            return;
          }
          promises.forEach((promise) => {
            promise.then((value) => {
              pending--;
              if (done) return;
              if (value) {
                if (!value.low) {
                  finish(value);
                  return;
                }
                if (!roundLow || value.height > roundLow.height) roundLow = value;
              }
              if (pending === 0) finish(roundLow);
            });
          });
        });
        if (result) {
          if (!result.low) {
            clean = result;
            break;
          }
          if (!bestLow || result.height > bestLow.height) bestLow = result;
          break;
        }
        if (waveStats.ads > 0) {
          log(
            'encodings : ' +
              waveStats.ads +
              ' type(s) encore publicitaire(s), vague ' +
              waves +
              ' (' +
              (Date.now() - started) +
              ' ms)'
          );
        }
        if (Date.now() - started >= budget - 300) break;
      }
      if (!clean) clean = bestLow;
      if (clean) {
        encodingsCache[channel] = {
          text: clean.text,
          playerType: clean.playerType,
          clean: true,
          at: Date.now()
        };
        log(
          'encodings propres via ' +
            clean.playerType +
            (clean.low ? ' (qualite reduite ' + clean.height + 'p)' : '') +
            ' (' +
            (Date.now() - started) +
            ' ms)'
        );
        return clean;
      }
      log('aucune session propre au demarrage (' + (Date.now() - started) + ' ms)');
      return null;
    }

    async function tryCleanBackup(channel, stream, info, playerType, stats) {
      try {
        const token = await requestToken(channel, playerType);
        if (!token) return null;
        const encResponse = await deps.fetch(buildUsherUrl(channel, stream, token));
        if (encResponse.status !== 200) return null;
        const encodings = await encResponse.text();

        // Correspondance exacte obligatoire : renvoyer une variante d'une
        // autre resolution au niveau demande provoque l'erreur 4000.
        const variantUrl = findVariant(encodings, info, true);
        if (!variantUrl) return null;

        const variantResponse = await deps.fetch(variantUrl);
        if (variantResponse.status !== 200) return null;
        const variantText = await variantResponse.text();
        if (!variantText) return null;

        if (hasAds(variantText)) {
          // Pas de log par type : le bilan de la vague est logue une fois.
          if (stats) stats.ads++;
          return null;
        }
        return { text: variantText, variantUrl, playerType };
      } catch (err) {
        log('source ' + playerType + ' : erreur ' + (err && err.message));
        return null;
      }
    }

    // `round` = nombre de recherches deja echouees pour cette variante.
    // round 0 : tous les types sont testes. Ensuite : sous-ensemble en rotation
    // (cfg.retryPlayerTypes) pour ne pas matraquer Twitch pendant un pod.
    async function getCleanBackup(channel, stream, info, round) {
      const started = Date.now();
      const failedRounds = Math.max(0, Number(round) || 0);
      // On interroge une NOUVELLE session pour chaque type, y compris celui
      // de la session courante : une pub (mid-roll) est attachee a la session,
      // pas au playerType, donc une session fraiche n'a pas la pub en cours.
      const allTypes = cfg.playerTypes.slice();
      let types = allTypes;
      const poolSource = Array.isArray(cfg.retryPlayerTypes) ? cfg.retryPlayerTypes : [];
      const pool = poolSource.filter((t) => allTypes.indexOf(t) !== -1);
      if (failedRounds > 0 && pool.length) {
        const size = Math.max(1, Math.min(pool.length, cfg.retryTypeCount || 4));
        const offset = ((failedRounds - 1) * size) % pool.length;
        const subset = [];
        for (let i = 0; i < size; i++) subset.push(pool[(offset + i) % pool.length]);
        types = subset;
      }
      const stats = { ads: 0 };
      const clean = await firstClean(
        types.map((playerType) =>
          withTimeout(
            tryCleanBackup(channel, stream, info, playerType, stats),
            cfg.maxBackupMs || 2500
          )
        )
      );
      if (clean) {
        backupLogAt[channel] = 0;
        log('source propre trouvée via ' + clean.playerType + ' (' + (Date.now() - started) + ' ms)');
        return clean;
      }
      // Un seul bilan par vague, au plus un toutes les 10 s par chaine.
      const now = Date.now();
      if (now - (backupLogAt[channel] || 0) > 10000) {
        backupLogAt[channel] = now;
        log(
          'recherche session propre : ' +
            types.length +
            ' type(s) testé(s), ' +
            stats.ads +
            ' encore publicitaire(s)' +
            (failedRounds > 0 ? ' (tentative ' + (failedRounds + 1) + ')' : '') +
            ' (' +
            (Date.now() - started) +
            ' ms)'
        );
      }
      return null;
    }

    async function fetchText(url) {
      try {
        const response = await deps.fetch(url);
        if (response.status !== 200) return null;
        return await response.text();
      } catch {
        return null;
      }
    }

    // Mode experimental "sauter le mid-roll" : retire un bloc de segments pub
    // situe avant des segments live (structure d'un mid-roll en fin de coupure
    // ou d'une session dont Twitch garde le bloc pub en tete). La lecture
    // reprend directement sur le direct, sans ecran noir. Renvoie null si la
    // playlist ne contient aucun segment live apres le bloc pub (pre-roll pur
    // ou fenetre 100 % pub) : le repli habituel s'applique alors.
    function skipAdPod(url, text) {
      if (typeof text !== 'string' || text.indexOf('#EXTINF') === -1) return null;
      const lines = text.replace(/\r/g, '').split('\n');
      const segs = [];
      let blockStart = -1;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (
          l.startsWith('#EXT-X-MAP:') ||
          l.startsWith('#EXT-X-PROGRAM-DATE-TIME') ||
          (l.startsWith('#EXT-X-DISCONTINUITY') && !l.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE'))
        ) {
          if (blockStart === -1) blockStart = i;
        } else if (l.startsWith('#EXTINF')) {
          let uri = '';
          for (let j = i + 1; j < lines.length; j++) {
            const nxt = lines[j].trim();
            if (!nxt || nxt.startsWith('#')) continue;
            uri = nxt;
            break;
          }
          segs.push({
            start: blockStart === -1 ? i : blockStart,
            live: l.includes(',live'),
            secs: parseFloat(l.slice(8)) || 0,
            uri
          });
          blockStart = -1;
        }
      }
      if (!segs.length) return null;

      // On ne garde que le bloc live final (apres un ou plusieurs segments
      // pub). S'il n'y a pas de segment live en fin de playlist, on ne touche
      // pas : retirer les pubs laisserait le lecteur sans images.
      let firstTrailingLive = segs.length;
      while (firstTrailingLive > 0 && segs[firstTrailingLive - 1].live) firstTrailingLive--;
      const trailingLive = segs.length - firstTrailingLive;
      if (firstTrailingLive === 0 || trailingLive === 0) return null;
      let hasAdBefore = false;
      for (let k = 0; k < firstTrailingLive; k++) {
        if (!segs[k].live) hasAdBefore = true;
      }
      if (!hasAdBefore) return null;

      const seqMatch = text.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/);
      if (!seqMatch) return null;
      const dropped = firstTrailingLive;
      let droppedSecs = 0;
      for (let k = 0; k < dropped; k++) {
        droppedSecs += segs[k].secs;
        if (!segs[k].live && segs[k].uri) {
          adSegments.set(resolveSegment(segs[k].uri, url), Date.now());
          adSegments.set(segs[k].uri, Date.now());
        }
      }

      const keepFrom = segs[firstTrailingLive].start;
      const firstSegLine = segs[0].start;
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (i < firstSegLine) {
          if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
            out.push('#EXT-X-MEDIA-SEQUENCE:' + (Number(seqMatch[1]) + dropped));
            continue;
          }
          if (l.startsWith('#EXT-X-TWITCH-ELAPSED-SECS:')) {
            const elapsed = parseFloat(l.slice(27));
            out.push(
              Number.isFinite(elapsed)
                ? '#EXT-X-TWITCH-ELAPSED-SECS:' + (elapsed + droppedSecs).toFixed(3)
                : l
            );
            continue;
          }
          if (l.startsWith('#EXT-X-START:')) continue;
          if (
            l.startsWith('#EXT-X-DATERANGE') &&
            /CLASS="twitch-(stitched-ad|ad-quartile|maf-ad)"/.test(l)
          ) {
            continue;
          }
          if (
            l.startsWith('#EXT-X-DATERANGE') &&
            l.includes('CLASS="twitch-stream-source"') &&
            !l.includes('STREAM-SOURCE="live"')
          ) {
            continue;
          }
          out.push(l);
        } else if (i < keepFrom) {
          // Bloc pub retire : on conserve le retour au direct s'il y figure.
          if (l.startsWith('#EXT-X-DATERANGE') && l.includes('STREAM-SOURCE="live"')) out.push(l);
        } else {
          if (l.startsWith('#EXT-X-DISCONTINUITY') || l.startsWith('#EXT-X-TWITCH-LIVE-SEQUENCE')) {
            continue;
          }
          if (l.startsWith('#EXT-X-TWITCH-PREFETCH:')) continue;
          out.push(l);
        }
      }
      return {
        text: out.join('\n'),
        dropped,
        fromSeq: Number(seqMatch[1]),
        toSeq: Number(seqMatch[1]) + dropped
      };
    }

    function applySkip(key, url, text) {
      const skip = skipAdPod(url, text);
      if (!skip) return null;
      const last = skipLogAt[key] || 0;
      if (Date.now() - last > 15000) {
        skipLogAt[key] = Date.now();
        log(
          'pub sautée : bloc de ' +
            skip.dropped +
            ' segment(s) retiré (MEDIA-SEQUENCE ' +
            skip.fromSeq +
            ' -> ' +
            skip.toSeq +
            ')'
        );
      }
      return skip.text;
    }

    function applyStrip(key, url, text) {
      // Applique aussi aux playlists 100 % pub (pre-roll ou fenetre mid-roll
      // sans segment live) : les segments pub sont identifies puis servis par
      // le filler local (aucun octet de pub telecharge). La structure de la
      // playlist reste intacte (memes EXTINF, MEME MEDIA-SEQUENCE), donc le
      // lecteur avance normalement sur le filler noir en attendant le direct.
      const strip = stripPlaylist(url, text);
      if (strip.stripped === 0 && text.indexOf('stitched-ad') === -1) return null;

      if (deps.onStrip) {
        try {
          deps.onStrip(strip.duration);
        } catch {
          /* ignore */
        }
      }

      const last = stripLogAt[key] || 0;
      if (Date.now() - last > 15000) {
        stripLogAt[key] = Date.now();
        log(
          'pub remplacée par un écran noir (' +
            strip.stripped +
            ' segment(s)' +
            (strip.duration ? ', ' + Math.round(strip.duration) + ' s' : '') +
            ')'
        );
      }
      return strip.text;
    }

    async function processVariant(url, text) {
      const info = variantIndex[url] || variantIndex[url.split('?')[0]];
      if (!info) return text;
      if (!hasAds(text)) {
        const cleanKey = info.channel + '|' + info.resolution;
        delete failCache[cleanKey];
        delete retryFailures[cleanKey];
        return text;
      }

      const stream = streams[info.channel];
      if (!stream) return text;

      const key = info.channel + '|' + info.resolution;
      const nowDetect = Date.now();
      if (nowDetect - (detectLogAt[key] || 0) > 10000) {
        detectLogAt[key] = nowDetect;
        log('pub détectée (' + info.channel + ', ' + info.resolution + ')');
      }

      // On ne met JAMAIS en cache un manifeste live : chaque poll doit renvoyer
      // des segments frais, sinon le lecteur se fige au bout du buffer.
      // On met en cache uniquement l'URL de la session propre ; son horodatage
      // est rafraichi a chaque poll tant qu'elle reste propre.
      const cached = sourceCache[key];
      if (cached && Date.now() - cached.at < 10000) {
        const freshText = await fetchText(cached.variantUrl);
        if (freshText && !hasAds(freshText)) {
          cached.at = Date.now();
          delete retryFailures[key];
          return freshText;
        }
        delete sourceCache[key];
      }

      // Repli quand aucune session propre n'est disponible : d'abord le saut
      // de pod (mode experimental), sinon le strip (filler muet / ecran noir).
      const fallbackAds = () => {
        if (cfg.skipMidrollAds) {
          const skipped = applySkip(key, url, text);
          if (skipped) return skipped;
        }
        if (cfg.stripAds) {
          const stripped = applyStrip(key, url, text);
          if (stripped) return stripped;
        }
        return null;
      };

      // failCache contient l'instant AVANT lequel il ne faut pas relancer de
      // recherche. Pendant ce delai, on se contente du repli.
      const retryAt = failCache[key] || 0;
      if (Date.now() < retryAt) {
        const handled = fallbackAds();
        return handled || text;
      }

      const rollKind = adRollKind(text);

      if (cfg.variantSubstitution === false) {
        failCache[key] = Date.now() + 5000;
        const handled = fallbackAds();
        if (handled) return handled;
        log('pub laissée (son coupé par main.js)');
        return text;
      }

      // Une pub (pre-roll comme mid-roll) est attachee a la SESSION en cours,
      // pas au flux : une session fraiche lors d'un mid-roll est propre (verifie
      // en direct). On cherche donc toujours une session propre, y compris
      // pendant un mid-roll de 180 s.
      const searchStart = Date.now();
      const round = retryFailures[key] || 0;
      let searchPromise = pendingSearch[key];
      if (!searchPromise) {
        searchPromise = getCleanBackup(info.channel, stream, info, round).then((result) => {
          if (result) {
            delete failCache[key];
            delete retryFailures[key];
            sourceCache[key] = {
              variantUrl: result.variantUrl,
              playerType: result.playerType,
              at: Date.now()
            };
          }
          if (pendingSearch[key] === searchPromise) delete pendingSearch[key];
          return result;
        });
        pendingSearch[key] = searchPromise;
      }
      const softMs =
        cfg.backupSoftMs === undefined ? 800 : Math.max(0, cfg.backupSoftMs);
      const backup = await Promise.race([
        searchPromise,
        new Promise((resolve) => setTimeout(() => resolve(null), softMs))
      ]);
      if (backup) {
        delete failCache[key];
        delete retryFailures[key];
        sourceCache[key] = {
          variantUrl: backup.variantUrl,
          playerType: backup.playerType,
          at: Date.now()
        };
        log(
          'pub contournée via ' +
            backup.playerType +
            ' (' +
            info.resolution +
            (rollKind === 'midroll' ? ', mid-roll' : '') +
            ')'
        );
        return backup.text;
      }

      // Echec : on retente pendant la pub avec un delai progressif pour
      // basculer des qu'une session propre apparait sans matraquer Twitch :
      // 1er echec -> retryCooldownMs (1 s), 2e -> 2 s, 3e et suivants ->
      // retryMaxCooldownMs (3 s max). Configurable (tests).
      const base =
        cfg.retryCooldownMs === undefined ? 1000 : Math.max(0, cfg.retryCooldownMs);
      const cap =
        cfg.retryMaxCooldownMs === undefined ? 3000 : Math.max(base, cfg.retryMaxCooldownMs);
      const failures = (retryFailures[key] || 0) + 1;
      retryFailures[key] = failures;
      const cooldown = Math.min(cap, base * failures);
      failCache[key] = Date.now() + cooldown;

      const handled = fallbackAds();
      if (handled) return handled;

      log(
        'aucune source propre : pub laissée (son coupé par main.js, ' +
          (Date.now() - searchStart) +
          ' ms)'
      );
      return text;
    }

    function looksLikePlaylist(url) {
      if (typeof url !== 'string') return false;
      const clean = url.trim();
      if (clean.includes('/channel/hls/') && !clean.includes('picture-by-picture')) return true;
      return clean.split('?')[0].endsWith('.m3u8');
    }

    function cloneWithText(text, original) {
      const headers = new Headers();
      let type = null;
      try {
        type = original && original.headers ? original.headers.get('content-type') : null;
      } catch {
        type = null;
      }
      headers.set('content-type', type || 'application/vnd.apple.mpegurl');
      return new Response(text, { status: 200, headers });
    }

    async function handle(url) {
      const clean = String(url || '').trim();
      if (!clean) return null;

      try {
        if (clean.includes('/channel/hls/') && !clean.includes('picture-by-picture')) {
          const parsed = new URL(clean);
          const match = parsed.pathname.match(/\/([^/]+)\.m3u8$/);
          if (!match) return null;
          const channel = match[1];
          parsed.searchParams.delete('parent_domains');
          const entry = streams[channel] || (streams[channel] = { usherParams: '', apiV2: false });
          entry.usherParams = parsed.search;
          entry.apiV2 = parsed.pathname.includes('/api/v2/');
          entry.at = Date.now();
          pruneCaches();

          // Substitution au niveau du manifeste racine : le lecteur ne voit
          // qu'une seule session (la propre), donc plus de melange de variantes
          // entre deux sessions, qui provoquait l'erreur 4000 du lecteur.
          if (cfg.encodingsSubstitution !== false) {
            // Le manifeste d'origine est recupere en parallele pour connaitre
            // la qualite source maximale et refuser une session bridee (360p).
            const originalPromise = deps.fetch(parsed.toString());
            const originalTextPromise = originalPromise
              .then((r) => (r && r.status === 200 ? r.clone().text() : null))
              .catch(() => null);
            const cleanEnc = await getCleanEncodings(channel, entry, originalTextPromise);
            if (cleanEnc) {
              processEncodings(channel, cleanEnc.text);
              entry.sourceType = cleanEnc.playerType;
              return cloneWithText(cleanEnc.text, null);
            }
            const response = await originalPromise;
            if (response.status !== 200) return response;
            const text = (await originalTextPromise) || '';
            processEncodings(channel, text);
            // Aucune session propre : on reutilise la session d'origine (celle
            // que le lecteur a deja demandee) pendant 2 min. Sans ce cache, les
            // re-demandes du manifeste racine au demarrage ouvraient une
            // nouvelle session a chaque fois, donc un nouveau pre-roll et un
            // ecran noir reparti de zero -> chargement infini.
            if (text) {
              encodingsCache[channel] = {
                text,
                playerType: 'origine',
                clean: false,
                at: Date.now()
              };
            }
            log('encodings capturés (' + channel + ')');
            return response;
          }

          const response = await deps.fetch(parsed.toString());
          if (response.status !== 200) return response;
          const text = await response.clone().text();
          processEncodings(channel, text);
          log('encodings capturés (' + channel + ')');
          return response;
        }

        const noQuery = clean.split('?')[0];
        const knownVariant = noQuery.endsWith('.m3u8')
          ? variantIndex[clean] || variantIndex[noQuery]
          : null;
        if (knownVariant) {
          // Session active : on garde son index et son entree "streams" vivants
          // pour qu'une longue diffusion ne soit jamais purgee en plein episode.
          const nowAt = Date.now();
          knownVariant.at = nowAt;
          const activeStream = streams[knownVariant.channel];
          if (activeStream) activeStream.at = nowAt;
          const response = await deps.fetch(clean);
          if (response.status !== 200) return response;
          const text = await response.clone().text();
          const replaced = await processVariant(clean, text);
          if (replaced === text) return response;
          return cloneWithText(replaced, response);
        }
      } catch (err) {
        log('erreur moteur : ' + (err && err.message));
      }

      return null;
    }

    return { handle, looksLikePlaylist, isAdSegment, adFiller };
  }

  /* ================================================================== */
  /* BOOTSTRAP WORKER (sérialisé dans le blob)                           */
  /* ================================================================== */
  function workerBootstrap(cfg, engineFactory) {
    'use strict';

    const realFetch = self.fetch.bind(self);
    const pendingGql = new Map();
    const log = function () {
      const line = [].slice.call(arguments).join(' ');
      try {
        console.log('[Twitch Clean]', line);
      } catch {}
      try {
        self.postMessage({ __twabLog: line });
      } catch {}
    };

    self.addEventListener('message', (event) => {
      const data = event.data;
      if (!data) return;
      if (data.__twabCfg) {
        // Mise a jour a chaud des reglages (popup) sans recharger la page.
        try {
          Object.assign(cfg, data.__twabCfg);
        } catch {}
        try {
          event.stopImmediatePropagation();
        } catch {}
        return;
      }
      if (!data.__twabGqlResult) return;
      const resolve = pendingGql.get(data.__twabGqlResult.id);
      if (resolve) {
        pendingGql.delete(data.__twabGqlResult.id);
        resolve(data.__twabGqlResult);
      }
      // Message interne : le code Twitch (listener enregistre apres le notre)
      // ne doit pas le recevoir.
      try {
        event.stopImmediatePropagation();
      } catch {}
    });

    function gql(channel, playerType, anonymous) {
      return new Promise((resolve) => {
        const id = Math.random().toString(36).slice(2);
        pendingGql.set(id, resolve);
        try {
          self.postMessage({ __twabGql: { id, channel, playerType, anonymous: anonymous === true } });
        } catch {
          pendingGql.delete(id);
          resolve(null);
          return;
        }
        setTimeout(() => {
          if (pendingGql.delete(id)) resolve(null);
        }, 1500);
      });
    }

    const engine = engineFactory(cfg, { fetch: realFetch, gql, log });

    // Le lecteur peut appeler fetch avec une chaine, un Request ou un URL :
    // on normalise pour ne jamais laisser passer un segment pub.
    function inputUrl(input) {
      if (typeof input === 'string') return input;
      if (input && typeof input === 'object') {
        if (typeof input.url === 'string') return input.url; // Request
        if (typeof input.href === 'string') return input.href; // URL
      }
      return '';
    }

    self.fetch = function (url, init) {
      if (cfg.vaftOff) return realFetch(url, init);
      const u = inputUrl(url);
      if (u) {
        if (engine.isAdSegment(u)) {
          const filler = engine.adFiller();
          if (filler) return Promise.resolve(filler);
        }
        if (engine.looksLikePlaylist(u)) {
          return engine
            .handle(u)
            .then((response) => response || realFetch(url, init))
            .catch(() => realFetch(url, init));
        }
      }
      return realFetch(url, init);
    };

    log('worker vidéo intercepté (mode agressif)');
  }

  /* ================================================================== */
  /* THREAD PRINCIPAL : capture du hash GQL + moteur page                 */
  /* ================================================================== */

  const STRIP_OFF_ATTR = 'data-twab-strip-off';
  const SKIP_MIDROLL_ATTR = 'data-twab-skip-midroll';
  const DISABLED_ATTR = 'data-twab-disabled';

  // Interrupteur maitre "Activer le bloqueur" : desactive tout (SSAI, strip,
  // saut de mid-roll, mute) en plus des regles reseau coupees par background.js.
  function isMasterDisabled() {
    try {
      return !!(document.documentElement && document.documentElement.hasAttribute(DISABLED_ATTR));
    } catch {
      return false;
    }
  }

  function isVaftDisabled() {
    try {
      return (
        !document.documentElement ||
        document.documentElement.hasAttribute(VAFT_OFF_ATTR) ||
        document.documentElement.hasAttribute(DISABLED_ATTR)
      );
    } catch {
      return false;
    }
  }

  function isStripDisabled() {
    try {
      return !document.documentElement || document.documentElement.hasAttribute(STRIP_OFF_ATTR);
    } catch {
      return true;
    }
  }

  function isSkipMidrollEnabled() {
    try {
      return !!document.documentElement && document.documentElement.hasAttribute(SKIP_MIDROLL_ATTR);
    } catch {
      return false;
    }
  }

  const nativeFetch = window.fetch.bind(window);
  const state = {
    hash: CFG.hashFallback,
    headers: { 'client-id': CFG.clientId },
    deviceId: null
  };

  function randomId(length) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = '';
    for (let i = 0; i < length; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
    return out;
  }

  function inspectGql(bodyText, headers) {
    if (!bodyText || bodyText.indexOf('PlaybackAccessToken') === -1) return;
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return;
    }
    if (!body || body.operationName !== 'PlaybackAccessToken') return;

    const hash =
      body.extensions &&
      body.extensions.persistedQuery &&
      body.extensions.persistedQuery.sha256Hash;
    if (hash) state.hash = hash;

    // Jamais d'authorization ni de client-integrity : inutiles (toujours exclus
    // des requetes de secours) et sensibles.
    const keep = ['client-id', 'client-version', 'client-session-id', 'x-device-id'];
    for (const name of keep) {
      let value = null;
      try {
        value = headers.get(name);
      } catch {
        value = null;
      }
      if (value) state.headers[name] = value;
    }
    LOG('headers GQL capturés (' + Object.keys(state.headers).join(', ') + ')');
  }

  async function mainGql(channel, playerType, anonymous) {
    if (!state.deviceId) state.deviceId = randomId(32);

    const headers = {
      'content-type': 'application/json',
      'client-id': state.headers['client-id'] || CFG.clientId,
      'x-device-id': state.deviceId
    };

    if (!anonymous) {
      // On rejoue uniquement les en-tetes non sensibles captures
      // (client-id, client-version, client-session-id, x-device-id).
      for (const name of Object.keys(state.headers)) {
        headers[name] = state.headers[name];
      }
    }

    // "site-ios" est le playerType "site" demande avec platform "ios" (vu
    // propre sur des flux ou "site" web a un pre-roll).
    const gqlPlayerType = playerType === 'site-ios' ? 'site' : playerType;
    const platform =
      playerType === 'autoplay' ? 'android' : playerType === 'site-ios' ? 'ios' : 'web';
    const body = {
      operationName: 'PlaybackAccessToken',
      variables: {
        isLive: true,
        login: channel,
        isVod: false,
        vodID: '',
        playerType: gqlPlayerType,
        platform
      },
      extensions: {
        persistedQuery: { version: 1, sha256Hash: state.hash }
      }
    };

    try {
      const response = await nativeFetch('https://gql.twitch.tv/gql', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(1500) : undefined
      });
      const text = await response.text();
      return { status: response.status, body: text };
    } catch (err) {
      return { status: 0, body: String(err && err.message) };
    }
  }

  const pageEngine = createEngine(CFG, { fetch: nativeFetch, gql: mainGql, log: LOG, onStrip: markStrip });

  let stripTimer = null;

  function markStrip(seconds) {
    try {
      const rootEl = document.documentElement;
      if (!rootEl) return;
      const until = Date.now() + (seconds || 30) * 1000;
      rootEl.setAttribute('data-twab-strip-until', String(until));
      if (stripTimer) clearTimeout(stripTimer);
      stripTimer = setTimeout(() => {
        rootEl.removeAttribute('data-twab-strip-until');
      }, (seconds || 30) * 1000 + 2000);
    } catch {
      /* ignore */
    }
  }

  // Le lecteur peut appeler fetch avec une chaine, un Request ou un URL.
  function inputUrl(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input === 'object') {
      if (typeof input.url === 'string') return input.url; // Request
      if (typeof input.href === 'string') return input.href; // URL
    }
    return '';
  }

  window.fetch = function (input, init) {
    if (isVaftDisabled()) return nativeFetch.apply(this, arguments);
    try {
      const url = inputUrl(input);

      CFG.stripAds = !isStripDisabled();
      CFG.skipMidrollAds = isSkipMidrollEnabled();

      if (url && pageEngine.isAdSegment(url)) {
        const filler = pageEngine.adFiller();
        if (filler) return Promise.resolve(filler);
      }

      if (url.includes('gql.twitch.tv/gql')) {
        const headers = new Headers(
          (init && init.headers) || (input instanceof Request ? input.headers : undefined)
        );
        if (init && typeof init.body === 'string') {
          inspectGql(init.body, headers);
        } else if (input instanceof Request) {
          input
            .clone()
            .text()
            .then((text) => inspectGql(text, headers))
            .catch(() => {});
        }
      }

      if (pageEngine.looksLikePlaylist(url)) {
        return pageEngine
          .handle(url)
          .then((response) => response || nativeFetch.apply(this, arguments))
          .catch(() => nativeFetch.apply(this, arguments));
      }
    } catch {
      /* ne jamais casser la page */
    }

    return nativeFetch.apply(this, arguments);
  };

  /* ================================================================== */
  /* REMPLACEMENT DE window.Worker                                       */
  /* ================================================================== */

  function readBlobSync(blobUrl) {
    try {
      const request = new XMLHttpRequest();
      request.open('GET', blobUrl, false);
      request.overrideMimeType('text/javascript');
      request.send();
      if (request.status === 200 || request.responseText) return request.responseText;
    } catch {
      /* ignore */
    }
    return null;
  }

  const wrappedWorkers = new Set();

  function currentWorkerCfg() {
    const masterOff = isMasterDisabled();
    return {
      vaftOff: isVaftDisabled(),
      stripAds: !masterOff && !isStripDisabled(),
      skipMidrollAds: !masterOff && isSkipMidrollEnabled()
    };
  }

  // Propage un changement de reglage (popup) aux workers video deja interceptes :
  // sans cela, "Ecran noir" / "Sauter les mid-roll" / l'interrupteur maitre
  // n'etaient pris en compte qu'apres un F5.
  function broadcastConfig() {
    if (!wrappedWorkers.size) return;
    const msg = { __twabCfg: currentWorkerCfg() };
    for (const worker of wrappedWorkers) {
      try {
        worker.postMessage(msg);
      } catch {
        /* worker termine */
      }
    }
  }

  function watchSettings() {
    try {
      const rootEl = document.documentElement;
      if (!rootEl || typeof MutationObserver !== 'function') return;
      const obs = new MutationObserver(() => broadcastConfig());
      obs.observe(rootEl, {
        attributes: true,
        attributeFilter: [DISABLED_ATTR, VAFT_OFF_ATTR, STRIP_OFF_ATTR, SKIP_MIDROLL_ATTR]
      });
    } catch {
      /* ignore */
    }
  }

  function installWorkerHook() {
    const BaseWorker = window.Worker;
    if (!BaseWorker) return;

    const blobUrls = [];
    window.addEventListener('pagehide', () => {
      for (const url of blobUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
      blobUrls.length = 0;
      wrappedWorkers.clear();
    });

    const WrappedWorker = class Worker extends BaseWorker {
      constructor(url, options) {
        let isTwitchWorker = false;
        try {
          isTwitchWorker = new URL(url).origin.endsWith('.twitch.tv');
        } catch {
          isTwitchWorker = false;
        }

        if (!isTwitchWorker) {
          super(url, options);
          return;
        }

        if (isVaftDisabled()) {
          LOG(
            'worker Twitch laissé intact (' +
              (isMasterDisabled() ? 'bloqueur désactivé' : 'mode agressif désactivé') +
              ')'
          );
          super(url, options);
          return;
        }

        const originalJs = readBlobSync(url);
        if (!originalJs) {
          LOG('worker Twitch détecté mais script illisible → non intercepté');
          super(url, options);
          return;
        }

        let blobUrl;
        try {
          const workerCfg = Object.assign({}, CFG, {
            vaftOff: false,
            stripAds: !isStripDisabled(),
            skipMidrollAds: isSkipMidrollEnabled()
          });
          const source =
            'const __engineFactory = ' +
            createEngine.toString() +
            ';\n(' +
            workerBootstrap.toString() +
            ')(' +
            JSON.stringify(workerCfg) +
            ', __engineFactory);\n;\n' +
            originalJs;
          blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
          blobUrls.push(blobUrl);
        } catch (err) {
          LOG('construction du worker impossible : ' + (err && err.message));
          super(url, options);
          return;
        }

        super(blobUrl, options);
        wrappedWorkers.add(this);

        this.addEventListener('message', async (event) => {
          const data = event.data;
          if (data && data.__twabLog) {
            LOG('[worker] ' + data.__twabLog);
            return;
          }
          if (!data || !data.__twabGql) return;
          const result = await mainGql(
            data.__twabGql.channel,
            data.__twabGql.playerType,
            data.__twabGql.anonymous
          );
          try {
            this.postMessage({
              __twabGqlResult: { id: data.__twabGql.id, status: result.status, body: result.body }
            });
          } catch {}
        });
      }
    };

    try {
      window.Worker = WrappedWorker;
      LOG('hook window.Worker installé');
    } catch (err) {
      LOG('hook window.Worker impossible : ' + (err && err.message));
    }
  }

  installWorkerHook();
  if (document.documentElement) watchSettings();
  else document.addEventListener('DOMContentLoaded', watchSettings, { once: true });
  LOG('moteur SSAI prêt (mode agressif)');
})();
