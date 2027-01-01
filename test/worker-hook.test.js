const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'hls.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error(name + ' introuvable');
  let i = src.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, j + 1);
    }
  }
  throw new Error(name + ' non terminée');
}

const createEngine = new Function('return ' + extractFunction('createEngine'))();

const ENCODINGS = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=1280x720,FRAME-RATE=60.000,CODECS="avc1.640020"',
  'https://video.example.test/a.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=90,RESOLUTION=960x540,FRAME-RATE=30.000,CODECS="avc1.4d001f"',
  'https://video.example.test/normal.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=80,RESOLUTION=640x360,FRAME-RATE=30.000,CODECS="avc1.4d001f"',
  'https://video.example.test/low.m3u8'
].join('\n');

const BACKUP_ENCODINGS = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=1280x720,FRAME-RATE=60.000,CODECS="avc1.640020"',
  'https://backup.example.test/b.m3u8'
].join('\n');

const AD_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:2',
  '#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad",START-DATE="2026-01-01T00:00:00Z"',
  '#EXTINF:2.000,',
  'https://video.example.test/ad1.ts',
  '#EXTINF:2.000,live',
  'https://video.example.test/live1.ts'
].join('\n');

const CLEAN_PLAYLIST = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.000,live\nhttps://backup.example.test/live1.ts';
const NORMAL_PLAYLIST = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.000,live\nhttps://video.example.test/live1.ts';
const MIDROLL_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:2',
  '#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad",DURATION=15,X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL"',
  '#EXTINF:2.000,Amazon|1',
  'https://video.example.test/ad1.ts',
  '#EXTINF:2.000,live',
  'https://video.example.test/live1.ts'
].join('\n');

function makeDeps(gqlStatus) {
  const requests = [];
  const fetch = (url) => {
    const u = String(url);
    requests.push(u);
    if (u.includes('/channel/hls/') && u.includes('sig='))
      return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
    if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
    if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
    if (u.includes('backup.example.test/b.m3u8'))
      return Promise.resolve(new Response(CLEAN_PLAYLIST, { status: 200 }));
    if (u.endsWith('/normal.m3u8')) return Promise.resolve(new Response(NORMAL_PLAYLIST, { status: 200 }));
    return Promise.resolve(new Response('nope', { status: 404 }));
  };
  const gql = (channel, playerType) =>
    Promise.resolve(
      gqlStatus === 200
        ? { status: 200, body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'tok', signature: 'sig' } } }) }
        : { status: gqlStatus, body: '{"error":"unauthorized"}' }
    );
  return { fetch, gql, requests };
}

const CFG = {
  clientId: 'x',
  hashFallback: 'h',
  playerTypes: ['site', 'popout'],
  encodingsSubstitution: false,
  variantSubstitution: true,
  adSignifiers: ['stitched-ad', 'EXT-X-CUE-OUT']
};

(async () => {
  // 1) Pub remplacée par une source propre
  {
    const deps = makeDeps(200);
    const engine = createEngine(CFG, deps);
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const res = await engine.handle('https://video.example.test/a.m3u8');
    const text = await res.text();
    const ok = text.includes('backup.example.test/live1.ts') && !text.includes('stitched-ad');
    console.log('[1] pub remplacée :', ok);
    if (!ok) process.exitCode = 1;
  }

  // 2) Playlist saine intacte
  {
    const deps = makeDeps(200);
    const engine = createEngine(CFG, deps);
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const res = await engine.handle('https://video.example.test/normal.m3u8');
    const text = await res.text();
    const ok = text === NORMAL_PLAYLIST;
    console.log('[2] playlist saine intacte :', ok);
    if (!ok) process.exitCode = 1;
  }

  // 3) Token refusé -> on renvoie la playlist d'origine
  {
    const deps = makeDeps(403);
    const engine = createEngine(CFG, deps);
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const res = await engine.handle('https://video.example.test/a.m3u8');
    const text = await res.text();
    const ok = text === AD_PLAYLIST;
    console.log('[3] token 403 -> repli propre :', ok);
    if (!ok) process.exitCode = 1;
  }

  // 4) URL non playlist -> null (pass-through)
  {
    const deps = makeDeps(200);
    const engine = createEngine(CFG, deps);
    const res = await engine.handle('https://video.example.test/ad1.ts');
    console.log('[4] segment ignoré :', res === null);
    if (res !== null) process.exitCode = 1;
  }

  // 5) Deux polls pendant une pub : le manifeste live doit être rafraîchi, pas figé
  {
    let seq = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8')) {
          seq++;
          return Promise.resolve(
            new Response(
              '#EXTM3U\n#EXTINF:2.000,live\nhttps://backup.example.test/seg' + seq + '.ts',
              { status: 200 }
            )
          );
        }
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };

    const engine = createEngine(CFG, deps);
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const t1 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const t2 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok =
      t1.includes('backup.example.test/seg') &&
      t2.includes('backup.example.test/seg') &&
      t1 !== t2;
    console.log('[5] manifeste live rafraîchi :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 6) Methode "strip" : segments pub identifies + filler servi a la place
  {
    const deps = makeDeps(403);
    const stripCfg = {
      clientId: 'x',
      hashFallback: 'h',
      playerTypes: ['site'],
      stripAds: true,
      adSegmentTtl: 60000,
      adFillerB64: 'AAECAw==',
      adSignifiers: ['stitched-ad', 'EXT-X-CUE-OUT']
    };
    const engine = createEngine(stripCfg, deps);
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    await engine.handle('https://video.example.test/a.m3u8');

    const adMarked = engine.isAdSegment('https://video.example.test/ad1.ts') === true;
    const liveUntouched = engine.isAdSegment('https://video.example.test/live1.ts') === false;
    const hasStripped = (await (await engine.handle('https://video.example.test/a.m3u8')).text()).includes('ad1.ts');
    const filler = engine.adFiller();
    const fillerOk = !!filler && filler.status === 200 && filler.headers.get('content-type') === 'video/mp4';
    const ok = adMarked && liveUntouched && hasStripped && fillerOk;
    console.log('[6] strip : segment pub remplace par un filler :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 7) Substitution au niveau des encodings (evite le melange de sessions)
  {
    const deps = makeDeps(200);
    const cfgSub = Object.assign({}, CFG, { encodingsSubstitution: true });
    const engine = createEngine(cfgSub, deps);
    const res = await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await res.text();
    const ok = text === BACKUP_ENCODINGS;

    const variant = await engine.handle('https://backup.example.test/b.m3u8');
    const variantText = await variant.text();
    const ok2 = variantText === CLEAN_PLAYLIST;

    console.log('[7] encodings propres substitues :', ok && ok2);
    if (!ok || !ok2) process.exitCode = 1;
  }
  // 8) MIDROLL : une session fraiche (nouveau token) est propre -> contournee
  {
    let gqlCalls = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(MIDROLL_PLAYLIST, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(CLEAN_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () => {
        gqlCalls++;
        return Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        });
      },
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, { stripAds: true, adSegmentTtl: 60000, adFillerB64: 'AAECAw==' }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok = gqlCalls > 0 && text === CLEAN_PLAYLIST;
    console.log('[8] midroll : session fraiche utilisee :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 bis) Racine : une session propre mais bridee en 360p est refusee
  {
    const LOW_ENCODINGS = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=10,RESOLUTION=640x360,FRAME-RATE=30.000,CODECS="avc1.4d001f"',
      'https://backup.example.test/b.m3u8'
    ].join('\n');
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig=low'))
          return Promise.resolve(new Response(LOW_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/') && u.includes('sig=ok'))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(CLEAN_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: (channel, playerType) =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({
            data: {
              streamPlaybackAccessToken: {
                value: 'v',
                signature: playerType === 'site' ? 'low' : 'ok'
              }
            }
          })
        }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, { encodingsSubstitution: true, playerTypes: ['site', 'popout'] }),
      deps
    );
    const text = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = text === BACKUP_ENCODINGS && !text.includes('640x360');
    console.log('[9 bis] racine : session 360p refusee, source conservee :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 ter) Racine : original 1440p, session propre 1080p -> acceptee (pas de 360p)
  {
    const ENCODINGS_1440 = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=200,RESOLUTION=2560x1440,FRAME-RATE=60.000,CODECS="avc1.64002a"',
      'https://video.example.test/high.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=1280x720,FRAME-RATE=60.000,CODECS="avc1.640020"',
      'https://video.example.test/a.m3u8'
    ].join('\n');
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS_1440, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(CLEAN_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, { encodingsSubstitution: true, playerTypes: ['site'] }),
      deps
    );
    const text = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = text === BACKUP_ENCODINGS;
    console.log('[9 ter] racine : 1440p -> 1080p propre accepte :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 quater) Racine : une session propre trouvee est reutilisee (pas de flip-flop)
  {
    const deps = makeDeps(200);
    const engine = createEngine(Object.assign({}, CFG, { encodingsSubstitution: true }), deps);
    const first = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    // Ensuite toutes les sessions retombent en pub (token refuse) : le cache doit tenir.
    deps.gql = () => Promise.resolve({ status: 403, body: 'nope' });
    const second = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = first === BACKUP_ENCODINGS && second === BACKUP_ENCODINGS;
    console.log('[9 quater] racine : session propre reutilisee (cache) :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 quinquies) Racine : aucune session propre -> la session d'origine est
  // reutilisee pour les re-demandes (pas de nouveau pre-roll a chaque fois)
  {
    let gqlCalls = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        // La session fraiche reste publicitaire (pre-roll) : aucune propre
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () => {
        gqlCalls++;
        return Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        });
      },
      log: () => {}
    };
    const engine = createEngine(Object.assign({}, CFG, { encodingsSubstitution: true, playerTypes: ['site'] }), deps);
    const first = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const callsAfterFirst = gqlCalls;
    const second = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = first === ENCODINGS && second === ENCODINGS && callsAfterFirst > 0 && gqlCalls === callsAfterFirst;
    console.log('[9 quinquies] racine : session de secours reutilisee (pas de nouveau pre-roll) :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 sexies) Racine : aucune session >= 720p propre, mais une 360p propre
  // -> acceptee en dernier recours (mieux qu'un flux bloque)
  {
    const LOW_ENCODINGS = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=10,RESOLUTION=640x360,FRAME-RATE=30.000,CODECS="avc1.4d001f"',
      'https://backup.example.test/b.m3u8'
    ].join('\n');
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(LOW_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(CLEAN_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };
    const engine = createEngine(Object.assign({}, CFG, { encodingsSubstitution: true, playerTypes: ['site', 'popout'] }), deps);
    const text = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = text === LOW_ENCODINGS;
    console.log('[9 sexies] racine : session 360p propre acceptee en dernier recours :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 6 bis) Playlist 100 % pub (pre-roll ou fenetre mid-roll sans live) :
  // les segments pub sont interceptes et remplaces par le filler local, la
  // structure de la playlist reste intacte (aucun octet de pub telecharge)
  {
    const FULL_AD = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad",DURATION=30,X-TV-TWITCH-AD-ROLL-TYPE="PREROLL"',
      '#EXT-X-TWITCH-PREFETCH:https://video.example.test/ad3.ts',
      '#EXTINF:2.000,Amazon|1',
      'https://video.example.test/ad1.ts',
      '#EXTINF:2.000,Amazon|2',
      'https://video.example.test/ad2.ts'
    ].join('\n');
    const deps = makeDeps(403);
    const stripCfg = {
      clientId: 'x',
      hashFallback: 'h',
      playerTypes: ['site'],
      encodingsSubstitution: false,
      variantSubstitution: true,
      stripAds: true,
      adSegmentTtl: 60000,
      adFillerB64: 'AAECAw==',
      adSignifiers: ['stitched-ad', 'EXT-X-CUE-OUT']
    };
    let stripMs = null;
    const customDeps = Object.assign({}, deps, {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(FULL_AD, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      onStrip: (ms) => {
        stripMs = ms;
      }
    });
    const engine = createEngine(stripCfg, customDeps);
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const filler = engine.adFiller();
    const ok =
      text.includes('#EXTINF:2.000,Amazon|1') &&
      text.includes('https://video.example.test/ad1.ts') &&
      text.includes('https://video.example.test/ad2.ts') &&
      !text.includes('PREFETCH') &&
      engine.isAdSegment('https://video.example.test/ad1.ts') === true &&
      engine.isAdSegment('https://video.example.test/ad2.ts') === true &&
      stripMs === 30 &&
      !!filler &&
      filler.status === 200 &&
      filler.headers.get('content-type') === 'video/mp4';
    console.log('[6 bis] playlist 100% pub : segments remplaces par le filler local :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 septies) Racine : la session de secours expire vite, la demande
  // suivante retente et recupere une session propre
  {
    let adPhase = true;
    let gqlCalls = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(adPhase ? AD_PLAYLIST : CLEAN_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () => {
        gqlCalls++;
        return Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        });
      },
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, { encodingsSubstitution: true, playerTypes: ['site'], fallbackCacheMs: 0 }),
      deps
    );
    const first = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    adPhase = false;
    const callsAfterFirst = gqlCalls;
    const second = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = first === ENCODINGS && second === BACKUP_ENCODINGS && gqlCalls > callsAfterFirst;
    console.log('[9 septies] racine : secours expire vite -> session propre recuperee :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9 octies) Racine : 1re vague 100 % pub, 2e vague propre -> retentee
  {
    let probes = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8')) {
          probes++;
          return Promise.resolve(new Response(probes === 1 ? AD_PLAYLIST : CLEAN_PLAYLIST, { status: 200 }));
        }
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, { encodingsSubstitution: true, playerTypes: ['site'], maxSearchWaves: 2 }),
      deps
    );
    const text = await (
      await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true')
    ).text();
    const ok = text === BACKUP_ENCODINGS && probes === 2;
    console.log('[9 octies] racine : 2e vague apres 1re vague 100% pub :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 10) Variante : pendant une pub, la recherche est relancee apres le delai
  // cfg.retryCooldownMs (~1 s par defaut) pour basculer des qu'une session est propre
  {
    let backupPolls = 0;
    let gqlCalls = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8')) {
          backupPolls++;
          return Promise.resolve(
            new Response(backupPolls === 1 ? AD_PLAYLIST : CLEAN_PLAYLIST, { status: 200 })
          );
        }
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () => {
        gqlCalls++;
        return Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        });
      },
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        encodingsSubstitution: false,
        playerTypes: ['site'],
        retryCooldownMs: 30,
        stripAds: false,
        skipMidrollAds: false
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const t1 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const t2 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const callsAfterTwo = gqlCalls;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const t3 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok =
      t1 === AD_PLAYLIST &&
      t2 === AD_PLAYLIST &&
      callsAfterTwo === 1 &&
      t3 === CLEAN_PLAYLIST &&
      gqlCalls === 2;
    console.log('[10] variante : nouvelle recherche apres le delai de retry :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 11) Marqueurs pub residuels sur une playlist 100 % live : consideree propre
  {
    const MARKER_LIVE = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad",DURATION=15,X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL"',
      '#EXTINF:2.000,live',
      'https://backup.example.test/live1.ts'
    ].join('\n');
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(MARKER_LIVE, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, { encodingsSubstitution: false, playerTypes: ['site'] }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok = text === MARKER_LIVE;
    console.log('[11] marqueur pub residuel + segments live : session propre :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 12) Mode "sauter le mid-roll" : bloc pub avant des segments live retire,
  // MEDIA-SEQUENCE avance, segments pub marques (filler si re-demandes)
  {
    const SKIP_ROLL = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-MEDIA-SEQUENCE:100',
      '#EXT-X-TWITCH-ELAPSED-SECS:50.000',
      '#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad",DURATION=4,X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL"',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:2.000,Amazon|1',
      'https://video.example.test/ad1.ts',
      '#EXTINF:2.000,Amazon|2',
      'https://video.example.test/ad2.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:2.000,live',
      'https://video.example.test/live1.ts',
      '#EXTINF:2.000,live',
      'https://video.example.test/live2.ts'
    ].join('\n');
    let onStripCalls = 0;
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(SKIP_ROLL, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () => Promise.resolve({ status: 403, body: 'nope' }),
      log: () => {},
      onStrip: () => {
        onStripCalls++;
      }
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        encodingsSubstitution: false,
        playerTypes: ['site'],
        stripAds: false,
        skipMidrollAds: true,
        retryCooldownMs: 1000
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok =
      text.includes('live1.ts') &&
      text.includes('live2.ts') &&
      !text.includes('ad1.ts') &&
      !text.includes('ad2.ts') &&
      !text.includes('stitched-ad') &&
      text.includes('#EXT-X-MEDIA-SEQUENCE:102') &&
      text.includes('#EXT-X-TWITCH-ELAPSED-SECS:54.000') &&
      engine.isAdSegment('https://video.example.test/ad1.ts') === true &&
      onStripCalls === 0;
    console.log('[12] skip mid-roll : bloc pub retire, direct conserve :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 13) Recherche lente : le poll ne bloque pas plus que backupSoftMs, la
  // recherche continue en arriere-plan et le poll suivant prend la session propre
  {
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(BACKUP_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8')) {
          return new Promise((resolve) =>
            setTimeout(() => resolve(new Response(CLEAN_PLAYLIST, { status: 200 })), 60)
          );
        }
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        encodingsSubstitution: false,
        playerTypes: ['site'],
        stripAds: false,
        skipMidrollAds: false,
        backupSoftMs: 10,
        retryCooldownMs: 1000
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const t0 = Date.now();
    const t1 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const elapsed = Date.now() - t0;
    await new Promise((resolve) => setTimeout(resolve, 120));
    const t2 = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok = t1 === AD_PLAYLIST && elapsed < 55 && t2 === CLEAN_PLAYLIST;
    console.log('[13] recherche en arriere-plan : poll rapide puis session propre :', ok);
    if (!ok) process.exitCode = 1;
  }
  // 9) Variante : pas de melange de sessions (source d'erreurs 3000/4000)
  {
    let gqlCalls = 0;
    const deps = makeDeps(200);
    const origGql = deps.gql;
    deps.gql = () => {
      gqlCalls++;
      return origGql();
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        variantSubstitution: false,
        stripAds: true,
        adSegmentTtl: 60000,
        adFillerB64: 'AAECAw=='
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok =
      gqlCalls === 0 &&
      text.includes('ad1.ts') &&
      engine.isAdSegment('https://video.example.test/ad1.ts') === true;
    console.log('[9] variante : pas de melange de sessions :', ok);
    if (!ok) process.exitCode = 1;
  }

  // 14) Mise a jour en un clic : versions, Release GitHub, ZIP (deflate) et
  // chemins surs (pas de Zip Slip)
  {
    const updaterSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'updater.js'), 'utf8');
    const sandbox = {};
    const U = new Function('globalThis', updaterSrc + '\nreturn globalThis.TCUpdater;')(sandbox);

    async function makeZip(files) {
      const enc = new TextEncoder();
      const chunks = [];
      const central = [];
      let offset = 0;
      for (const f of files) {
        const name = enc.encode(f.name);
        const data = enc.encode(f.content);
        const crc = U.crc32(data);
        let method = 0;
        let stored = data;
        if (typeof CompressionStream === 'function') {
          const cs = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
          stored = new Uint8Array(await new Response(cs).arrayBuffer());
          method = 8;
        }
        const local = new Uint8Array(30 + name.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(8, method, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, stored.length, true);
        lv.setUint32(22, data.length, true);
        lv.setUint16(26, name.length, true);
        local.set(name, 30);
        chunks.push(local, stored);
        const cd = new Uint8Array(46 + name.length);
        const cv = new DataView(cd.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(10, method, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, stored.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, name.length, true);
        cv.setUint32(42, offset, true);
        cd.set(name, 46);
        central.push(cd);
        offset += local.length + stored.length;
      }
      const cdSize = central.reduce((n, c) => n + c.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, files.length, true);
      ev.setUint16(10, files.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, offset, true);
      const out = new Uint8Array(offset + cdSize + 22);
      let p = 0;
      for (const c of chunks) {
        out.set(c, p);
        p += c.length;
      }
      for (const c of central) {
        out.set(c, p);
        p += c.length;
      }
      out.set(eocd, p);
      return out.buffer;
    }

    const versionsOk =
      U.isNewer('1.2.17', '1.2.16') === true &&
      U.isNewer('1.2.16', '1.2.16') === false &&
      U.isNewer('v1.3.0', '1.2.17') === true &&
      U.isNewer('1.2.9', '1.2.10') === false &&
      U.isNewer('nimporte', '1.2.16') === false;
    const release = U.parseRelease({
      tag_name: 'v1.2.17',
      assets: [{ name: 'twitch-clean.zip', browser_download_url: 'https://example.test/t.zip' }]
    });
    const releaseOk = release.latest === '1.2.17' && release.url === 'https://example.test/t.zip';
    const releaseDigest = U.parseRelease({
      tag_name: 'v1.2.17',
      assets: [
        {
          name: 'twitch-clean.zip',
          browser_download_url: 'https://example.test/t.zip',
          digest: 'sha256:' + 'ab'.repeat(32)
        }
      ]
    });
    const releaseOtherZip = U.parseRelease({
      tag_name: 'v1.2.17',
      assets: [{ name: 'autre.zip', browser_download_url: 'https://evil.test/x.zip' }]
    });
    const digestOk =
      releaseDigest.digest === 'ab'.repeat(32) &&
      releaseOtherZip.url === U.ZIP_FALLBACK_URL &&
      releaseOtherZip.digest === '';
    const pathsOk =
      U.safeEntryPath('../evil.txt') === null &&
      U.safeEntryPath('/etc/passwd') === null &&
      U.safeEntryPath('C:/x.txt') === null &&
      U.safeEntryPath('src/a:b.js') === null &&
      U.safeEntryPath('src/hls.js.') === null &&
      U.safeEntryPath('src/hls.js') === 'src/hls.js' &&
      U.safeEntryPath('src\\hls.js') === 'src/hls.js';

    const zip = await makeZip([
      { name: 'manifest.json', content: '{"manifest_version":3}' },
      { name: 'src/hls.js', content: 'console.log(1);' }
    ]);
    const entries = await U.unzip(zip);
    const byPath = Object.fromEntries(entries.map((e) => [e.path, new TextDecoder().decode(e.data)]));
    const unzipOk =
      entries.length === 2 &&
      byPath['manifest.json'] === '{"manifest_version":3}' &&
      byPath['src/hls.js'] === 'console.log(1);';

    let badRejected = false;
    try {
      await U.unzip(await makeZip([{ name: '../evil.txt', content: 'x' }]));
    } catch {
      badRejected = true;
    }

    const ok = versionsOk && releaseOk && digestOk && pathsOk && unzipOk && badRejected;
    console.log('[14] updater : versions, Release, ZIP et chemins surs :', ok);
    if (!ok) process.exitCode = 1;

    // 15) applyUpdate : telechargement, filtrage des fichiers, manifest.json
    // ecrit en dernier, dossier de destination mis a jour
    let seed = 123456789;
    const padArr = [];
    for (let i = 0; i < 3000; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      padArr.push(String.fromCharCode(33 + (seed % 94)));
    }
    const pad = padArr.join('');
    const zip15 = await makeZip([
      {
        name: 'manifest.json',
        content: '{"manifest_version":3,"name":"Twitch Clean","version":"1.2.17"}'
      },
      { name: 'src/hls.js', content: 'console.log("1.2.17");' },
      { name: 'src/pad.js', content: '/*' + pad + '*/' },
      { name: 'INSTALL.txt', content: 'notice' },
      { name: 'evil.bat', content: '@echo off' }
    ]);
    const written = {};
    const order = [];
    function fakeFile(name) {
      return {
        async createWritable() {
          let content = '';
          return {
            async write(blob) {
              content += await blob.text();
            },
            async close() {
              written[name] = content;
              order.push(name);
            }
          };
        }
      };
    }
    const fakeRoot = {
      async getFileHandle(name) {
        return fakeFile(name);
      },
      async getDirectoryHandle(name) {
        return {
          async getFileHandle(child) {
            return fakeFile(name + '/' + child);
          },
          async getDirectoryHandle(child) {
            return {
              async getFileHandle(grand) {
                return fakeFile(name + '/' + child + '/' + grand);
              }
            };
          }
        };
      }
    };
    const store = {};
    const prevChrome = global.chrome;
    const prevFetch = global.fetch;
    const statuses = [];
    try {
      global.chrome = {
        runtime: { getManifest: () => ({ version: '1.2.16' }) },
        storage: {
          local: {
            get: async (defaults) => {
              const out = {};
              for (const k of Object.keys(defaults)) out[k] = k in store ? store[k] : defaults[k];
              return out;
            },
            set: async (obj) => {
              Object.assign(store, obj);
            }
          }
        }
      };
      global.fetch = async (url) => {
        const u = String(url);
        if (u === U.RELEASES_API) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.2.17',
              assets: [
                { name: 'twitch-clean.zip', browser_download_url: 'https://example.test/twitch-clean.zip' }
              ]
            }),
            { status: 200 }
          );
        }
        if (u === 'https://example.test/twitch-clean.zip') {
          return new Response(zip15, { status: 200 });
        }
        throw new Error('URL inattendue : ' + u);
      };
      const result = await U.applyUpdate(fakeRoot, {
        onStatus: (s) => {
          if (s && s.step) statuses.push(s.step);
        }
      });
      const ok15 =
        result.updated === true &&
        result.latest === '1.2.17' &&
        result.files === 4 &&
        written['manifest.json'].includes('1.2.17') &&
        written['src/hls.js'].includes('1.2.17') &&
        written['src/pad.js'].length > 3000 &&
        written['INSTALL.txt'] === 'notice' &&
        written['evil.bat'] === undefined &&
        order[order.length - 1] === 'manifest.json' &&
        statuses.join(',') === 'download,extract,write,done' &&
        store.updateState &&
        store.updateState.latest === '1.2.17';
      console.log('[15] applyUpdate : telechargement, filtrage, manifest en dernier :', ok15);
      if (!ok15) process.exitCode = 1;

      // 16) applyUpdate refuse un ZIP qui n'est pas Twitch Clean
      const badZip = await makeZip([
        { name: 'manifest.json', content: '{"manifest_version":3,"name":"Autre","version":"9.9.9"}' },
        { name: 'src/hls.js', content: 'x' },
        { name: 'src/pad.js', content: '/*' + pad + '*/' }
      ]);
      global.fetch = async (url) => {
        const u = String(url);
        if (u === U.RELEASES_API) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.2.18',
              assets: [{ name: 'twitch-clean.zip', browser_download_url: 'https://example.test/twitch-clean.zip' }]
            }),
            { status: 200 }
          );
        }
        return new Response(badZip, { status: 200 });
      };
      const badWritten = {};
      let refused = false;
      try {
        await U.applyUpdate(
          {
            async getFileHandle(name) {
              return fakeFile(name);
            }
          },
          {}
        );
      } catch (err) {
        refused = /Twitch Clean/.test(String(err && err.message));
      }
      const ok16 = refused && Object.keys(badWritten).length === 0;
      console.log('[16] applyUpdate : ZIP etranger refuse sans rien ecrire :', ok16);
      if (!ok16) process.exitCode = 1;
    } finally {
      global.chrome = prevChrome;
      global.fetch = prevFetch;
    }
  }

  // 17) Pod ou tous les types sont pub : backoff 1 s -> 2 s -> 3 s max,
  // sous-ensemble de types en rotation apres le 1er echec complet, et un seul
  // log de bilan par vague (pas une ligne par type)
  {
    const calls = [];
    const logs = [];
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8') || u.endsWith('/b.m3u8'))
          return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: (channel, playerType) => {
        calls.push(playerType);
        return Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        });
      },
      log: (...args) => logs.push(args.join(' '))
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        playerTypes: ['site', 'popout', 'embed'],
        retryPlayerTypes: ['site', 'popout', 'embed'],
        retryTypeCount: 2,
        retryCooldownMs: 50,
        retryMaxCooldownMs: 150,
        backupSoftMs: 500,
        maxBackupMs: 400,
        encodingsSubstitution: false,
        stripAds: false,
        skipMidrollAds: false
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const A = 'https://video.example.test/a.m3u8';
    await (await engine.handle(A)).text();
    const n1 = calls.slice();
    const logsAfterFirst = logs.slice();
    await (await engine.handle(A)).text();
    const n2 = calls.length;
    await new Promise((resolve) => setTimeout(resolve, 70));
    await (await engine.handle(A)).text();
    const n3 = calls.slice(n2);
    await new Promise((resolve) => setTimeout(resolve, 130));
    await (await engine.handle(A)).text();
    const n4 = calls.slice(n2 + n3.length);
    await new Promise((resolve) => setTimeout(resolve, 190));
    await (await engine.handle(A)).text();
    const n5 = calls.slice(n2 + n3.length + n4.length);

    const summaryLines = logsAfterFirst.filter((l) => l.includes('recherche session propre'));
    const typeSpam = logsAfterFirst.filter((l) => /^(site|popout|embed) : flux encore publicitaire/.test(l));
    const summaryOk =
      summaryLines.length === 1 &&
      typeSpam.length === 0 &&
      summaryLines[0].includes('3 type(s) testé(s), 3 encore publicitaire(s)');
    const ok =
      n1.join(',') === 'site,popout,embed' &&
      n2 === 3 &&
      n3.join(',') === 'site,popout' &&
      n4.join(',') === 'embed,site' &&
      n5.join(',') === 'popout,embed' &&
      summaryOk;
    console.log('[17] anti-matraquage : backoff 1-2-3 s, types en rotation, log unique :', ok);
    if (!ok) process.exitCode = 1;
  }

  // 18) Pre-roll / fenetre 100 % pub : le hook fetch ne laisse partir aucun
  // segment pub sur le reseau (filler local uniquement)
  {
    const FULL_AD = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad",DURATION=30.235,X-TV-TWITCH-AD-ROLL-TYPE="PREROLL"',
      '#EXTINF:2.000,Amazon|1',
      'https://video.example.test/ad1.ts?dna=abc',
      '#EXTINF:2.000,Amazon|2',
      'https://video.example.test/ad2.ts?dna=def',
      '#EXTINF:2.000,Amazon|3',
      'https://video.example.test/ad3.ts?dna=ghi'
    ].join('\n');
    const deps = {
      fetch: (url) => {
        const u = String(url);
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(FULL_AD, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () => Promise.resolve({ status: 403, body: 'nope' }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        playerTypes: ['site'],
        encodingsSubstitution: false,
        variantSubstitution: true,
        stripAds: true,
        skipMidrollAds: false,
        adSegmentTtl: 60000,
        adFillerB64: 'AAECAw=='
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const segments = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const network = [];
    const fillers = [];
    for (const seg of segments) {
      if (engine.isAdSegment(seg)) {
        const f = engine.adFiller();
        if (f) fillers.push(f.status);
      } else {
        network.push(seg);
      }
    }
    const ok =
      segments.length === 3 &&
      network.length === 0 &&
      fillers.length === 3 &&
      fillers.every((s) => s === 200) &&
      text.includes('MEDIA-SEQUENCE:0') &&
      engine.isAdSegment('https://video.example.test/ad1.ts?dna=abc') === true;
    console.log('[18] 100% pub : aucun segment pub sur le reseau (filler local) :', ok);
    if (!ok) process.exitCode = 1;
  }

  // 19) Updater : une panne reseau n'est pas deguisee en "deja a jour",
  // l'empreinte SHA-256 et la version du ZIP sont verifiees avant d'ecrire.
  {
    const updaterSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'updater.js'), 'utf8');
    const sandbox = {};
    const U = new Function('globalThis', updaterSrc + '\nreturn globalThis.TCUpdater;')(sandbox);
    const store = {};
    const prevChrome = global.chrome;
    const prevFetch = global.fetch;
    const prevCrypto = global.crypto;
    let writes = 0;
    const dir = {
      async getFileHandle() {
        writes++;
        throw new Error('ne doit pas ecrire');
      },
      async getDirectoryHandle() {
        writes++;
        throw new Error('ne doit pas ecrire');
      }
    };
    try {
      global.chrome = {
        runtime: { getManifest: () => ({ version: '1.2.20' }) },
        storage: {
          local: {
            get: async (defaults) => {
              const out = {};
              for (const k of Object.keys(defaults)) out[k] = k in store ? store[k] : defaults[k];
              return out;
            },
            set: async (obj) => {
              Object.assign(store, obj);
            }
          }
        }
      };

      // 19a) erreur reseau -> applyUpdate doit lever, pas renvoyer updated:false
      global.fetch = async () => new Response('down', { status: 503 });
      let errA = '';
      try {
        await U.applyUpdate(dir, {});
      } catch (e) {
        errA = String((e && e.message) || e);
      }
      const networkOk = /503/.test(errA) && writes === 0;

      // 19b) empreinte SHA-256 differente -> refus avant toute ecriture
      const zipData = new Uint8Array(2000);
      zipData.fill(65);
      global.fetch = async (url) => {
        const u = String(url);
        if (u === U.RELEASES_API) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.2.21',
              assets: [
                {
                  name: 'twitch-clean.zip',
                  browser_download_url: 'https://example.test/twitch-clean.zip',
                  digest: 'sha256:' + '00'.repeat(32)
                }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response(zipData, { status: 200 });
      };
      let errB = '';
      try {
        await U.applyUpdate(dir, {});
      } catch (e) {
        errB = String((e && e.message) || e);
      }
      const digestOk = /empreinte SHA-256/.test(errB) && writes === 0;

      // 19c) version du ZIP differente de la Release -> refus
      const buf = await (async () => {
        // petit ZIP stocke (methode 0) contenant un manifest 1.2.20
        const enc = new TextEncoder();
        const files = [
          {
            name: 'manifest.json',
            content: '{"manifest_version":3,"name":"Twitch Clean","version":"1.2.20"}'
          },
          { name: 'src/hls.js', content: 'x'.repeat(1500) }
        ];
        const chunks = [];
        const central = [];
        let offset = 0;
        for (const f of files) {
          const name = enc.encode(f.name);
          const data = enc.encode(f.content);
          const crc = U.crc32(data);
          const local = new Uint8Array(30 + name.length);
          const lv = new DataView(local.buffer);
          lv.setUint32(0, 0x04034b50, true);
          lv.setUint16(4, 20, true);
          lv.setUint32(14, crc, true);
          lv.setUint32(18, data.length, true);
          lv.setUint32(22, data.length, true);
          lv.setUint16(26, name.length, true);
          local.set(name, 30);
          chunks.push(local, data);
          const cd = new Uint8Array(46 + name.length);
          const cv = new DataView(cd.buffer);
          cv.setUint32(0, 0x02014b50, true);
          cv.setUint16(4, 20, true);
          cv.setUint16(6, 20, true);
          cv.setUint32(16, crc, true);
          cv.setUint32(20, data.length, true);
          cv.setUint32(24, data.length, true);
          cv.setUint16(28, name.length, true);
          cv.setUint32(42, offset, true);
          cd.set(name, 46);
          central.push(cd);
          offset += local.length + data.length;
        }
        const cdSize = central.reduce((n, c) => n + c.length, 0);
        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(8, files.length, true);
        ev.setUint16(10, files.length, true);
        ev.setUint32(12, cdSize, true);
        ev.setUint32(16, offset, true);
        const out = new Uint8Array(offset + cdSize + 22);
        let p = 0;
        for (const c of chunks) {
          out.set(c, p);
          p += c.length;
        }
        for (const c of central) {
          out.set(c, p);
          p += c.length;
        }
        out.set(eocd, p);
        return out.buffer;
      })();
      const digestBuf = require('crypto').createHash('sha256').update(Buffer.from(buf)).digest('hex');
      global.fetch = async (url) => {
        const u = String(url);
        if (u === U.RELEASES_API) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.2.21',
              assets: [
                {
                  name: 'twitch-clean.zip',
                  browser_download_url: 'https://example.test/twitch-clean.zip',
                  digest: 'sha256:' + digestBuf
                }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response(buf, { status: 200 });
      };
      let errC = '';
      try {
        await U.applyUpdate(dir, {});
      } catch (e) {
        errC = String((e && e.message) || e);
      }
      const versionOk = /Version du ZIP/.test(errC) && writes === 0;

      const ok19 = networkOk && digestOk && versionOk;
      if (!ok19) console.log('[19] details', { errA, errB, errC, writes });
      console.log('[19] updater : erreur reseau, empreinte SHA-256 et version ZIP verifiees :', ok19);
      if (!ok19) process.exitCode = 1;
    } finally {
      global.chrome = prevChrome;
      global.fetch = prevFetch;
      global.crypto = prevCrypto;
    }
  }

  // 20) Worker : fetch(Request) / fetch(URL) interceptes (filler) et reglages
  // propages a chaud (vaftOff) sans laisser passer de segment pub.
  {
    const realCalls = [];
    const listeners = [];
    const fakeSelf = {
      fetch: function (u) {
        const s = typeof u === 'string' ? u : u && u.url ? u.url : String(u);
        realCalls.push(s);
        return Promise.resolve(new Response('real', { status: 200 }));
      },
      addEventListener: (type, fn) => {
        if (type === 'message') listeners.push(fn);
      },
      postMessage: () => {}
    };
    const fakeFactory = (cfg, deps) => ({
      isAdSegment: (u) => String(u).includes('/ad1.ts'),
      adFiller: () => new Response('filler', { status: 200 }),
      looksLikePlaylist: (u) => String(u).includes('/a.m3u8'),
      handle: async (u) => new Response('playlist:' + u, { status: 200 })
    });
    // Evaluer directement workerBootstrap avec self = fakeSelf.
    const runBootstrap = new Function(
      'self',
      extractFunction('workerBootstrap') + '\nreturn workerBootstrap;'
    )(fakeSelf);
    const cfg = { vaftOff: false, stripAds: true, skipMidrollAds: false };
    runBootstrap(cfg, fakeFactory);

    const rReq = await fakeSelf.fetch(new Request('https://video.example.test/ad1.ts?x=1'));
    const rUrl = await fakeSelf.fetch(new URL('https://video.example.test/ad1.ts?x=2'));
    const rPlaylist = await fakeSelf.fetch(new URL('https://video.example.test/a.m3u8'));
    const intercepted =
      (await rReq.text()) === 'filler' &&
      (await rUrl.text()) === 'filler' &&
      (await rPlaylist.text()).startsWith('playlist:') &&
      realCalls.length === 0;

    let stopped = 0;
    listeners[0]({
      data: { __twabCfg: { vaftOff: true, stripAds: true, skipMidrollAds: false } },
      stopImmediatePropagation: () => {
        stopped++;
      }
    });
    const rAfter = await fakeSelf.fetch(new Request('https://video.example.test/ad1.ts?x=3'));
    const liveConfigOk =
      stopped === 1 &&
      cfg.vaftOff === true &&
      (await rAfter.text()) === 'real' &&
      realCalls.length === 1;

    const ok20 = intercepted && liveConfigOk;
    console.log('[20] worker : Request/URL interceptes + config a chaud :', ok20);
    if (!ok20) process.exitCode = 1;
  }

  // 21) findVariant strict : un codec different a la meme resolution est
  // refuse (evite l'erreur de decodage 3000), le strip prend le relais.
  {
    const HVEC_ENCODINGS = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=1280x720,FRAME-RATE=60.000,CODECS="hvc1.1.6.L120.90"',
      'https://backup.example.test/b.m3u8'
    ].join('\n');
    const fetched = [];
    const deps = {
      fetch: (url) => {
        const u = String(url);
        fetched.push(u);
        if (u.includes('/channel/hls/') && u.includes('sig='))
          return Promise.resolve(new Response(HVEC_ENCODINGS, { status: 200 }));
        if (u.includes('/channel/hls/')) return Promise.resolve(new Response(ENCODINGS, { status: 200 }));
        if (u.endsWith('/a.m3u8')) return Promise.resolve(new Response(AD_PLAYLIST, { status: 200 }));
        if (u.includes('backup.example.test/b.m3u8'))
          return Promise.resolve(new Response(CLEAN_PLAYLIST, { status: 200 }));
        return Promise.resolve(new Response('nope', { status: 404 }));
      },
      gql: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'v', signature: 's' } } })
        }),
      log: () => {}
    };
    const engine = createEngine(
      Object.assign({}, CFG, {
        playerTypes: ['site'],
        retryPlayerTypes: ['site'],
        encodingsSubstitution: false,
        variantSubstitution: true,
        stripAds: true,
        adSegmentTtl: 60000,
        adFillerB64: 'AAECAw=='
      }),
      deps
    );
    await engine.handle('https://usher.ttvnw.net/api/channel/hls/testchan.m3u8?allow_source=true');
    const text = await (await engine.handle('https://video.example.test/a.m3u8')).text();
    const ok21 =
      fetched.some((u) => u.includes('/channel/hls/') && u.includes('sig=')) &&
      !fetched.some((u) => u.includes('b.m3u8')) &&
      engine.isAdSegment('https://video.example.test/ad1.ts') === true &&
      text.includes('ad1.ts');
    console.log('[21] codec different refuse en correspondance exacte :', ok21);
    if (!ok21) process.exitCode = 1;
  }

  // 22) Interrupteur maitre : les attributs data-twab-disabled coupent le
  // moteur SSAI (isVaftDisabled), background.js bascule le ruleset "ads"
  // (bonne API Chrome), et le manifeste ne demande plus les domaines pub.
  {
    const attrs = new Set();
    const fakeDocument = {
      documentElement: {
        hasAttribute: (name) => attrs.has(name)
      }
    };
    const isVaftDisabled = new Function(
      'document',
      'VAFT_OFF_ATTR',
      'DISABLED_ATTR',
      extractFunction('isVaftDisabled') + '\nreturn isVaftDisabled();'
    );
    const dflt = isVaftDisabled(fakeDocument, 'data-twab-vaft-off', 'data-twab-disabled');
    attrs.add('data-twab-disabled');
    const masterOff = isVaftDisabled(fakeDocument, 'data-twab-vaft-off', 'data-twab-disabled');
    attrs.clear();
    attrs.add('data-twab-vaft-off');
    const vaftOff = isVaftDisabled(fakeDocument, 'data-twab-vaft-off', 'data-twab-disabled');
    const engineOk = dflt === false && masterOff === true && vaftOff === true;

    const bg = fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8');
    const bgOk =
      bg.includes('disableRulesetIds') &&
      bg.includes('enableRulesetIds') &&
      !/disableRuleIds|enableRuleIds/.test(bg);

    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const hosts = manifest.host_permissions || [];
    const manifestOk =
      hosts.length === 4 &&
      hosts.some((h) => h.includes('twitch.tv')) &&
      !hosts.some((h) => h.includes('doubleclick') || h.includes('amazon-adsystem'));

    const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules', 'ads.json'), 'utf8'));
    const rulesOk =
      rules.some((r) => r.id === 7 && r.condition.requestDomains.includes('spade.twitch.tv')) &&
      rules.every((r) => r.action && r.action.type === 'block');

    const ok22 = engineOk && bgOk && manifestOk && rulesOk;
    console.log('[22] interrupteur maitre : SSAI coupe + ruleset DNR + permissions reduites :', ok22);
    if (!ok22) process.exitCode = 1;
  }
})();
