# Audit - Twitch Clean 1.2.20

Audit réalisé sur le code du dossier `twitch-clean` (extension MV3 locale,
publiée sur GitHub `redd1213/twitch-clean` ; dernière Release publique auditée :
v1.2.19 ; correctifs de l'audit : v1.2.20, locale tant qu'elle n'est pas publiée).
Périmètre : `manifest.json`, `rules/ads.json`, `src/*.js`, `src/*.html/css`, tests,
`make-zip.ps1`, `verify-checksums.ps1`, `Twitch-Clean.bat`, `Twitch-Clean-Update.ps1`.

---

## 1. Synthèse

| Axe | État |
| --- | --- |
| Sécurité (XSS, code distant) | Bon |
| Vie privée | Bon (tout est local) |
| Justesse du blocage réseau | Bon |
| Justesse du contournement SSAI | Correct, avec limites assumées |
| Robustesse / ressources | Corrigé sur les points critiques |
| Tests | 30/30 (simulation Node du moteur, mise à jour, worker, interrupteur maître) |
| Distribution | Installation hors store (dossier local + mises à jour GitHub) ; 4 `host_permissions` |
| Audit v1.2.20 | 0 critique, 0 haute, 4 moyennes, 9 faibles/hygiène — corrigées (§8) |

Verdict : **utilisable en usage personnel**, pas destiné à un store. Les deux
risques principaux sont (a) la fragilité de l'API Twitch et (b) le silence en cas
d'échec de détection — désormais couverts par des logs.

---

## 2. Anomalies trouvées et corrigées

### H1 — Cache de manifeste live (critique) — CORRIGÉ

**Problème** : la playlist propre était mise en cache 20 s et renvoyée telle
quelle à chaque poll. En HLS live, le lecteur redemande le manifeste toutes les
~2 s ; resservir le même manifeste pendant 20 s = pas de nouveaux segments =
gel du flux au bout du buffer.

**Correctif** : on ne cache plus le **texte** du manifeste, seulement la
**source propre** (URL de variante + type de lecteur) pendant 8 s. Chaque poll
re-télécharge le manifeste frais. Si la source n'est plus propre ou ne répond
plus, le cache est invalidé et la recherche complète reprend.

**Preuve** : test `[5] manifeste live rafraîchi` (deux polls → `seg1.ts` puis
`seg2.ts`).

### M1 — Fuite de blob URLs (moyen) — CORRIGÉ

Chaque worker intercepté crée un `blob:` URL jamais révoqué. Correctif :
registre + `revokeObjectURL` sur `pagehide`.

### M2 — `postMessage(..., '*')` (moyen) — CORRIGÉ

Les logs étaient envoyés avec `targetOrigin = '*'`, donc lisibles par n'importe
quelle origine. Correctif : `targetOrigin = location.origin`.

### M3 — Logs persistants entre sessions (moyen) — CORRIGÉ

Le panneau Diagnostic pouvait afficher des lignes d'une session précédente.
Correctif : le popup ne garde que les lignes depuis le dernier
`content script isolé prêt`.

### M4 — `minimum_chrome_version` manquant (moyen) — CORRIGÉ

`world: "MAIN"` dans `content_scripts` exige Chromium 111+. Ajout de
`"minimum_chrome_version": "111"`.

### M5 — Diagnostic d'injection (moyen) — AJOUTÉ

Le cas « aucun script injecté » était indétectable. Ajout :
- ping `tabs.sendMessage` → « Scripts : actifs/inactifs + erreur exacte » ;
- bouton de secours « Injecter sur cet onglet » (`chrome.scripting`) ;
- permission `scripting` (uniquement pour cette réparation manuelle).

### F1 — `hasAds` avec le substring `stitched` (faible) — ACCEPTÉ

Le marqueur large `stitched` pourrait produire un faux positif. Impact limité :
la source de secours diffuse le même contenu, et un faux positif ne mute pas le
son. À resserrer si des faux positifs sont observés.

### F2 — Scan texte du lecteur (faible) — ACCEPTÉ

`main.js` parcourt les `span/div` du lecteur toutes les 700 ms uniquement si
aucun sélecteur publicitaire ne matche. Coût négligeable sur une page Twitch.

### F3 — Mute qui écrase le volume manuel (faible) — ACCEPTÉ

Pendant une pub, un changement manuel de volume est restauré à la fin de la pub.
Comportement voulu, mais à documenter.

### F4 — Fichiers de dev dans l'extension (faible) — ACCEPTÉ

`test/` et `make-icons.ps1` sont chargés avec l'extension non empaquetée. Sans
impact ; à exclure avant une publication.

### F5 — Permissions d'hôte larges (faible) — ACCEPTÉ

12 domaines publicitaires sont déclarés, même si les règles DNR sont limitées aux
pages Twitch via `initiatorDomains`. Réduire avant publication.

### F6 — Pas de `all_frames` (faible) — ACCEPTÉ

Les lecteurs Twitch embarqués dans une iframe tierce ne sont pas couverts.
Ajouter `"all_frames": true` si besoin, en surveillant les doubles hooks.

### F7 — Compteur de badge non réinitialisé à la navigation (faible) — ACCEPTÉ

La `Map` du service worker garde le compte de l'onglet jusqu'à sa fermeture.

---

## 2 bis. Méthode « strip » (version 1.2.0, expérimental)

Ajout demandé pour couvrir le cas où **aucune variante propre n'existe** (pub
« collée » côté serveur sur toutes les qualités, cf. logs `rebeudeter`).

**Principe** (repris de TwitchAdSolutions / `strip.user.js`) :

1. Dans la playlist média, un segment dont la ligne `#EXTINF` **ne contient pas
   `,live`** est considéré comme publicitaire.
2. Son URL est mémorisée 5 minutes (`adSegmentTtl`).
3. Quand le lecteur `fetch` cette URL, le moteur renvoie un **filler fMP4 muet**
   (init segment de 1 137 octets) au lieu de la pub.
4. La playlist n'est **pas** amputée : la timeline et la numérotation des
   segments restent cohérentes, donc pas de gel ni de saut.
5. Les lignes `#EXT-X-TWITCH-PREFETCH` sont retirées pendant la pub (sinon le
   lecteur peut précharger et afficher un segment publicitaire).
6. Les URLs `X-TV-TWITCH-AD-URL` et `...-CLICK-TRACKING-URL` sont réécrites vers
   `https://twitch.tv` (neutralise le tracking de clic).

**Ce que ça fait / ne fait pas** :

- ✅ supprime l'image et le son de la pub, ainsi que le tracking de clic ;
- ❌ **ne raccourcit pas** la pub : on voit un écran figé pendant sa durée ;
- ❌ ne s'active que si le contournement par source propre a échoué.

**Risques assumés** :

| Risque | Mitigation |
| --- | --- |
| Le filler est un fMP4 alors que Twitch peut servir du MPEG-TS | le lecteur ignore un segment vide ; en cas d'échec, désactiver l'option |
| La convention `,live` change | aucun segment marqué → aucun strip, repli mute classique |
| Faux positif (segment de contenu sans `,live`) | écran figé sur 2 s, pas de casse durable |
| Le prefetch supprimé dégrade la latence | seulement pendant la pub |

**Réversibilité** : interrupteur « Écran noir sur les pubs restantes » dans le
popup, ou attribut `data-twab-strip-off` sur `<html>`. Désactivé → comportement
1.1.0 exactement.

**Test** : `[6] strip : segment pub remplace par un filler`.

## 2 ter. Changement de format Twitch (vérifié le 08/12/2026)

Constats faits en direct sur l'API (pas des suppositions) :

- le token `PlaybackAccessToken` **fonctionne toujours** (GQL 200) ;
- les variantes sont désormais en **fMP4** (segments `.mp4`, `#EXT-X-MAP`) et non
  plus en MPEG-TS — le filler fMP4 de la méthode strip est donc le bon format ;
- pré-roll : `#EXT-X-DATERANGE:CLASS="twitch-stitched-ad"` avec
  `DURATION=30.235` et `X-TV-TWITCH-AD-ROLL-TYPE="PREROLL"` ;
- segments pub : `#EXTINF:2.000,Amazon|...` (**sans** `,live`) ;
- segments de contenu : `#EXTINF:2.000,live` — la convention utilisée par le
  strip est donc toujours valide ;
- sur `kamet0` : `site` renvoie de la pub, mais `popout`, `mobile_web` et `embed`
  renvoient un flux propre.

**Conséquence sur le code** : l'ordre de recherche a été inversé
(`popout` → `mobile_web` → `embed` → `site`), la playlist courante provenant
presque toujours de `site`. Gain mesuré sur le moteur réel : **1 379 ms → 983 ms**
pour trouver la source propre. Un budget global de 2,5 s et un timeout GQL de
1,5 s (au lieu de 5 s) empêchent tout blocage long du démarrage.

### 2 ter.1 Authentification = pubs ciblées (1.2.2)

Logs utilisateur (session connectée) : les **4** types de lecteur renvoient
`flux encore publicitaire`. Tests anonymes sur la même période : `popout`,
`mobile_web` et `embed` sont **propres**.

Cause : `getCleanBackup` rejouait les en-têtes de la page, dont `authorization`
et `client-integrity`. Rejouer `client-integrity` hors de sa requête d'origine
est au mieux ignoré, au pire un 403 ; et une requête authentifiée est une
session publicitaire ciblée.

Correctif : le token de secours est demandé **en anonyme d'abord**
(`client-id` + `x-device-id` uniquement), puis avec les en-têtes de la page
**sans `authorization` ni `client-integrity`** si l'anonyme échoue (flux
restreint). Les journaux `pub détectée` sont aussi limités à une ligne / 10 s.

### 2 ter.2 Journal trop bavard

Les lignes `pub détectée` revenaient toutes les ~2 s (deux requêtes de playlist
par poll). Elles sont désormais limitées à une par couple chaîne/résolution
toutes les 10 s.

### 2 ter.3 Erreur 4000 : substitution au niveau racine (1.2.3)

Logs suivants : `source propre trouvée via popout (554 ms)` puis **erreur 4000**
du lecteur. Le token et la source étaient donc bons ; le problème était la
**substitution au niveau de la variante** : le lecteur avait démarré avec la
session `site`, puis recevait soudain une variante d'une autre session (`popout`).
Les `EXT-X-KEY` / `EXT-X-MAP` / séquences ne correspondaient plus → 4000.

Correctif : la substitution se fait désormais **dès le manifeste racine**
(`getCleanEncodings`). On demande le manifeste `popout` (puis les autres types),
on vérifie qu'une de ses variantes est réellement propre, et on renvoie **tout**
ce manifeste. Le lecteur ne voit qu'une seule session de bout en bout.

Mesure sur l'API réelle (`kamet0`, anonyme) : manifeste racine propre obtenu en
**819 ms**, variante propre en **27 ms**, aucun `stitched-ad`, `#EXTINF:2.000,live`.

### 2 ter.4 Pré-roll inévitable : recherche parallèle (1.2.4)

Logs du 12/12 (`domingo`) : au démarrage, les **4** sessions renvoient de la pub
(`flux encore publicitaire`), puis ~10 s plus tard une session `mobile_web`
devient propre. Ce n'est pas une régression du code : Twitch impose le pré-roll
à **toutes** les sessions créées pendant la fenêtre de pré-roll (la variante
capturée ne contient d'ailleurs que des segments pub, aucun segment de contenu —
voir `var_kamet0.m3u8`, 3 `#EXTINF` pub et zéro segment live).

Deux conséquences :
- il n'existe réellement aucune source propre pendant le pré-roll → l'écran noir
  est le seul recours, et il est **normal** ;
- dès qu'une session devient propre, il faut la trouver vite.

Optimisation : les 4 types de lecteur sont désormais interrogés **en parallèle**
(`firstClean`) au lieu d'être essayés l'un après l'autre. On obtient la première
session propre au lieu d'attendre la somme des tentatives. Le budget par
tentative est borné (`withTimeout`), et le cache d'échec est ramené à 5 s pour
retenter plus tôt pendant le pré-roll.

Mesure sur l'API réelle : les 4 tokens en parallèle répondent en ~315 ms,
`popout` propre en **815 ms**, variante en **26 ms**.

### 2 ter.5 Mid-roll : arrêt des recherches inutiles (1.2.5)

Logs du 18/12 (`joeykaotyk`) : après une coupure détectée, `mobile_web`,
`popout` et `embed` reviennent « flux encore publicitaire » à chaque cycle
pendant ~24 s. C'est logique : Twitch annonce une coupure par
`X-TV-TWITCH-AD-ROLL-TYPE` et, pendant un **MIDROLL**, toutes les sessions du
stream sont publicitaires en même temps. Chercher une autre session ne peut
donc pas réussir et génère des requêtes inutiles.

Correctif : le type de coupure est lu dans la ligne `stitched-ad` (comme dans
TwitchAdSolutions) :
- `MIDROLL` → **aucune** recherche de session, strip immédiat, et plus aucune
  tentative avant la fin annoncée (`X-TV-TWITCH-AD-POD-FILLED-DURATION`, min 15 s) ;
- `PREROLL` → recherches maintenues toutes les ~5 s (une session fraîche peut
  être propre avant la fin du pré-roll) ;
- type inconnu → 3 essais rapprochés puis temporisation à 12 s.

Les compteurs d'échec sont réinitialisés dès qu'une variante sans pub revient.

### 2 ter.6 Erreur 3000 (décodage) — fin du mélange de sessions au niveau variante (1.2.6)

L'utilisateur signale par intermittence l'**erreur 3000** de Twitch
(« erreur lors du décodage de la vidéo »). Causes possibles :
- la substitution **au niveau de la variante** encore active en repli : elle
  injecte des segments/init d'une autre session dans un flux déjà démarré
  (`EXT-X-MAP`, codec et contexte de décodeur différents) → erreur de décodage ;
- le filler du strip (init fMP4 `avc1` Main + `mp4a`, identique à
  TwitchAdSolutions) : `ftyp`+`moov` sans `moof/mdat`, remplacé dans un flux
  déjà initialisé ;
- ou une cause hors extension (accélération matérielle, pilote, flux).

Correctif : `variantSubstitution` passe à **`false`** par défaut. Seules
restent la substitution au niveau du **manifeste racine** (session unique de
bout en bout) et le **strip**. Le mélange de sessions au milieu d'un flux est
supprimé (test [9]). En popup, désactiver « Écran noir sur les pubs restantes »
permet d'isoler le filler si l'erreur revient.

### 2 ter.7 Mid-rolls de 180 s — recherche d'une session fraîche rétablie (1.2.7)

**Problème** : les mid-rolls annoncés à 180 s laissaient un écran noir très long.
La règle 1.2.5 considérait un mid-roll comme non contournable (`MIDROLL` →
aucune recherche, strip jusqu'à la fin annoncée).

**Constat** (surveillance en direct le 27/12, `probe9.js`) : un mid-roll est
attaché à la **session** (token), pas au flux. Pendant un mid-roll réel
(`payo`, 30 s annoncés, pods successifs), cinq sessions fraîches
(`embed`, `popout`, `mobile_web`, `autoplay` Android, `picture-by-picture`)
étaient **toutes propres**. Le skip `MIDROLL` empêchait donc de contourner une
coupure qui était contournable.

**Correctif** :
- `MIDROLL` ne court-circuite plus la recherche : comme pour un pré-roll,
  l'extension interroge une session fraîche par type (y compris celui de la
  session courante), en parallèle, et renvoie sa variante si elle est propre.
- `playerTypes` : `popout`, `embed`, `mobile_web`, `autoplay` (Android),
  `picture-by-picture`, `site` (ajout des deux types utilisés par
  TwitchAdSolutions/video-swap, qui échappent souvent aux pubs ciblées).
- `variantSubstitution` repasse à `true` (repli variante, désormais réservé aux
  cas où aucune session racine n'est propre) ; le choix de la variante exige
  la **même résolution et le même codec** (`CODECS`) que la session d'origine
  pour limiter les erreurs de décodage 3000/4000.
- Le cache de source propre est rafraîchi à chaque poll (10 s) au lieu
  d'expirer brutalement ; `failCache` espace les tentatives (3 s puis 8 s).
- Test [8] mis à jour : un mid-roll avec session propre est contourné.

**Risque résiduel** : si Twitch généralise le mid-roll à toutes les sessions
(comme le pré-roll), le repli strip + son coupé reprend le relais.

### 2 ter.8 Résolution bloquée en 320/360p au lancement (1.2.8)

**Problème signalé** : parfois, au lancement d'un stream, seule la résolution
320p est disponible.

**Cause** : régression introduite en 1.2.7. Les types `autoplay` (Android) et
`picture-by-picture` ne servent que **2 variantes : 640x360 et 284x160**
(vérifié sur `voltariux`), contrairement à `popout`/`embed`/`mobile_web`/`site`
qui proposent 1080p→160p. La substitution racine prenant la première session
propre qui répond, si `autoplay` gagnait la course, tout le manifeste racine
était remplacé par une session 360p : le lecteur n'avait plus que du 320/360p.

**Correctif** : le manifeste d'origine est récupéré en parallèle ; une session
propre n'est adoptée au niveau racine que si sa qualité maximale
(`maxResolutionArea`) est **au moins égale** à celle du manifeste d'origine.
Les sessions bridées sont rejetées et les autres types (source) sont retenus.
Test [9 bis] ajouté. Les types basse résolution restent utilisables au niveau
variante si la résolution demandée correspond exactement.

### 2 ter.9 Mise à jour en un double-clic (1.2.9)

**Besoin** : permettre aux amis de mettre à jour l'extension sans manipuler
les fichiers ni rouvrir la page des extensions.

**Mécanisme** :
- `Twitch-Clean.bat` (PowerShell intégré) télécharge le dernier
  `twitch-clean.zip` depuis la Release GitHub « latest », l'extrait et remplace
  `manifest.json`, `src/`, `rules/`, `icons/` dans `%LOCALAPPDATA%\TwitchClean`.
  À la première exécution il installe le dossier et l'ouvre ; ensuite il met à
  jour en place.
- `src/background.js` lit son propre `manifest.json` sur disque (cache contourné)
  et, si la version diffère de celle chargée en mémoire, appelle
  `chrome.runtime.reload()`. Vérification au démarrage, à chaque mise à jour
  d'onglet Twitch et sur message des scripts de contenu (throttle 10 s).
  Si la lecture du disque échoue, l'extension reste fonctionnelle et un clic
  sur « Actualiser » suffit.

**Limite** : Chrome/Brave ne permet pas à une extension non empaquetée de se
mettre à jour sans qu'un processus local remplace ses fichiers ; le `.bat` joue
ce rôle (un double-clic). Pas de nouvel appel réseau : le téléchargement se
fait par le script, l'extension ne contacte toujours aucun serveur.

### 2 ter.10 Garde-fou qualité trop strict en 1440p (1.2.10)

**Constat (logs du 30/12, `kamet0`)** : les 6 `playerTypes` renvoyaient
`qualite insuffisante (pas la source)`, puis `aucune session propre au
demarrage`. Cause : le flux d'origine est en **2560x1440**, alors qu'une
session fraîche anonyme plafonne à **1920x1080** (vérifié par sonde). Le
critère 1.2.8 exigeait une qualité ≥ source, donc refusait toutes les sessions
et empêchait aussi le contournement des mid-rolls.

**Correctif** : on compare la **hauteur** maximale et on exige
`hauteur_session >= min(hauteur_origine, 720)`. Conséquences :
- 1440p → 1080p propre accepté (au lieu de tout refuser) ;
- une session 360p reste refusée pour un flux ≥ 720p ;
- un flux source < 720p exige sa hauteur d'origine.
Test `[9 ter]` ajouté. Note : le repli variante garde l'exigence de résolution
exacte ; en 1440p un mid-roll non couvert par une session 1440p reste donc
strippé (écran noir bref) plutôt que de changer de résolution en plein flux.

### 2 ter.11 Flip-flop des encodings au démarrage — chargement infini (1.2.11)

**Constat (logs 31/12, `samueletienne`)** : le lecteur redemande le manifeste
racine plusieurs fois au démarrage. La 1re requête échoue (toutes les sessions
fraîches ont le pré-roll), la 2e trouve une session propre (`popout`, 800 ms),
la 3e retombe sur des sessions publicitaires. Chaque bascule remplace la
session en cours : le lecteur repart de zéro et reste bloqué sur l'écran noir /
le chargement.

**Correctif** : les encodings propres trouvés au niveau racine sont mis en
cache par chaîne pendant 2 min (`encodingsCache`, `cfg.encodingsCacheMs`). Les
requêtes racine suivantes réutilisent la même session propre au lieu de
relancer une recherche aléatoire. Test `[9 quater]` ajouté.

### 2 ter.12 Pré-roll imposé à toutes les sessions — relance en boucle (1.2.12)

**Constat (logs 31/12, `mynthos`)** : au démarrage, Twitch sert un pré-roll
(30 s) à **toutes** les sessions fraîches, quel que soit le `playerType`.
`encodingsCache` ne mémorisait que les sessions propres, donc les
re-demandes du manifeste racine par le lecteur (à 11:25:51 puis 11:25:56)
relançaient une recherche complète et ouvraient une nouvelle session, donc
un nouveau pré-roll : l'écran noir repartait de zéro à chaque fois.

**Correctif** : quand aucune session propre n'est trouvée, la session
d'origine est mise en cache 2 min (`clean: false`) et renvoyée aux requêtes
racine suivantes. Le lecteur reste sur une seule session : le pré-roll est
strippé une fois (écran noir 30 s) puis le flux live reprend normalement.
Test `[9 quinquies]` ajouté.

### 2 ter.13 Flux impossible à lancer (bouton play inactif) — repli 360p + filler sur playlist 100 % pub (1.2.13)

**Constat (logs 31/12, `mynthos`)** : lors de certaines fenêtres, Twitch sert un
pré-roll **à toutes** les sessions ; seules `autoplay`/`picture-by-picture`
étaient propres mais bridées à 360p, et notre garde-fou qualité les rejetait.
L'extension retombait alors sur le strip : la playlist de pré-roll ne contient
**que** des segments pub (`ad=3/3`, aucun segment `,live`). Le filler (fichier
fMP4 d'initialisation sans image) remplaçait tout → le lecteur restait en état
« pub » sans jamais avancer, bouton play inutilisable.

**Correctifs** :
1. Recherche racine en deux temps : on attend une session propre
   ≥ min(qualité source, 720p) ; si aucune n'aboutit, la meilleure session
   propre de qualité inférieure (360p) est retenue en dernier recours. Plus de
   bascule vers le strip quand `autoplay`/`picture-by-picture` sont propres.
   Test `[9 sexies]` ajouté.
2. Strip : si la playlist ne contient aucun segment `,live` (pré-roll pur), on
   ne remplace rien par le filler ; la playlist d'origine est renvoyée pour que
   la vraie pub se joue (son coupé par `main.js`) et que le lecteur reste
   pilotable. Test `[6 bis]` ajouté.

### 2 ter.14 Pub résiduelle au lancement — secours mis en cache trop longtemps (1.2.14)

**Constat (logs 31/12 11:34, `mynthos`)** : le flux se lance (1.2.13), mais une
vraie pub (muette) s'affiche au début. Twitch avait servi un pré-roll à toutes
les sessions à 11:34:34, puis `embed` est redevenu propre à 11:34:47. Comme la
session de secours était mise en cache 2 min par worker, le worker qui l'avait
cachée continuait de servir la session publicitaire (log
`session de secours reutilisee (cache)` à 11:34:51) et la pub restait à
l'écran.

**Correctifs** :
1. Le cache de secours n'est valable que **5 s** (`cfg.fallbackCacheMs`), le
   cache propre garde ses 2 min. Une requête racine ultérieure relance donc
   vite la recherche et bascule sur la session propre.
2. La recherche racine fait jusqu'à **2 vagues** dans le budget de 3 s
   (`cfg.maxSearchWaves`) : si une vague tombe sur une fenêtre 100 % pub, elle
   est retentée immédiatement.
   Tests `[9 septies]` et `[9 octies]` ajoutés.

### 2 ter.15 Fichier Twitch-Clean.bat bloqué par Windows (1.2.15)

**Constat** : `Twitch-Clean.bat` téléchargé depuis GitHub porte le marqueur
Mark-of-the-Web ; Brave/Edge affichent « fichier potentiellement dangereux » et
Windows peut refuser son exécution (« accès refusé »). Aucun code n'était en
cause (script de 13 lignes, téléchargement uniquement depuis la Release).

**Correctif de distribution** : une copie `Twitch-Clean.txt` est publiée dans la
Release et incluse dans le zip, avec la consigne de la renommer en
`Twitch-Clean.bat`. Téléchargé en `.txt`, le fichier n'est pas marqué exécutable
et ne porte pas le Mark-of-the-Web ; une fois renommé localement, il s'exécute
sans blocage et sert pour toutes les mises à jour (un double-clic).

**Mise à jour automatique** : le script installe aussi la tâche planifiée
Windows `TwitchCleanUpdate` (`schtasks /SC HOURLY`, utilisateur courant, sans
admin) qui exécute `%LOCALAPPDATA%\TwitchClean\Twitch-Clean-Update.ps1` chaque
heure. Le script compare la version du manifeste distant à celle installée,
s'arrête si identique, sinon remplace les fichiers et journalise dans
`update.log`. `background.js` (déjà présent) détecte le manifeste modifié et
appelle `chrome.runtime.reload()` à la prochaine page Twitch ; le bouton
« Actualiser » de `brave://extensions` fonctionne aussi. Aucun changement de
code de l'extension.

### 2 ter.16 Pubs résiduelles / coupures de 15 s (1.2.16)

**Constat (logs 31/12, `mynthos` et `tokyostreetview`)** : sur `mynthos`, les
10 types de lecteur testés renvoyaient de la pub au démarrage puis une session
propre arrivait ~8 s plus tard ; sur `tokyostreetview`, des mid-rolls étaient
servis à toutes les sessions (écran noir de 15 s répété).

**Correctifs** :
1. **Plus de types de lecteur** : ajout de `channel_home_live`, `dashboard`,
   `site-ios` (playerType `site` sur plateforme `ios`) et `frontpage`, observés
   propres en direct quand `site` a un pré-roll. `mainGql` envoie la bonne
   plateforme (`android` pour `autoplay`, `ios` pour `site-ios`).
2. **Détection des pubs par segments** : `hasAds` regarde les `#EXTINF` sans
   `,live` ; un marqueur `twitch-stitched-ad` résiduel sur une playlist 100 %
   live n'est plus considéré comme publicitaire. Test `[11]`.
3. **Nouvelle tentative toutes les ~1 s** (`cfg.retryCooldownMs`) au lieu de
   3 s puis 8 s. L'attente d'une source propre sur un poll est plafonnée à
   `cfg.backupSoftMs` (800 ms) : la recherche continue en arrière-plan et le
   poll suivant prend la session propre (pas de blocage de 2,5 s à chaque
   poll pendant une coupure). Tests `[10]` et `[13]`.
4. **Mode expérimental « Sauter les pubs mid-roll »** (case dans le popup,
   `chrome.storage.local.skipMidroll`, désactivé par défaut, attribut
   `data-twab-skip-midroll`) : `skipAdPod` retire un bloc de segments pub suivi
   de segments live, avance `#EXT-X-MEDIA-SEQUENCE` et
   `#EXT-X-TWITCH-ELAPSED-SECS` du nombre de segments retirés, supprime les
   DATERANGE `twitch-stitched-ad`/`ad-quartile`/`maf-ad`, les
   `EXT-X-DISCONTINUITY`, `EXT-X-TWITCH-PREFETCH` et `EXT-X-START`, et marque
   les URLs pub retirées dans `adSegments` pour que le worker réponde par le
   filler si le lecteur les redemande. Si aucun segment live ne suit le bloc
   (pré-roll pur), la fonction renvoie null et le repli normal (strip ou pub
   laissée) s'applique. Test `[12]`.

### 2 ter.17 Mise à jour en un clic depuis l'extension (1.2.17)

**Constat (31/12)** : chez un ami, `Twitch-Clean.bat` est bloqué par Windows
(« Accès refusé », SmartScreen / Contrôle intelligent des applications) et la
tâche planifiée ne peut pas être installée. Le bouton « Actualiser » de
`brave://extensions` ne télécharge rien : il recharge seulement les fichiers
du dossier. Objectif : permettre de mettre à jour sans `.bat`, sans store, en
un clic depuis l'extension.

**Implémentation** :
1. `src/updater.js` (partagé popup / `update.html` / service worker) :
   - `checkForUpdate` interroge `https://api.github.com/repos/redd1213/twitch-clean/releases/latest`
     et compare la version (`isNewer`, semver). Cache dans
     `chrome.storage.local.updateState`, throttles : 60 s (popup), 10 min
     (arrière-plan, `force` pour l'alarme).
   - `prepareDirectory` : réutilise le dossier TwitchClean mémorisé dans
     IndexedDB (`showDirectoryPicker` seulement la première fois ou si la
     permission a expiré) et vérifie qu'il contient bien `manifest.json` de
     Twitch Clean (`manifest_version: 3`, nom « Twitch Clean »).
   - `unzip` : lecture du répertoire central ZIP, `DecompressionStream('deflate-raw')`,
     CRC32 vérifié, `safeEntryPath` refuse chemins absolus, lecteurs et `..`
     (Zip Slip). Taille max 20 Mo par fichier.
   - `applyUpdate` : télécharge l'asset `twitch-clean.zip` (repli sur le lien
     `releases/latest/download`), vérifie le manifeste du ZIP, n'écrit que
     `manifest.json`, `INSTALL.txt`, `src/**`, `rules/**`, `icons/**` (jamais
     de `.bat`/`.ps1`), et écrit `manifest.json` **en dernier** pour ne jamais
     recharger sur un mélange ancien/nouveau. Erreur → la version en place
     reste intacte.
   - `reloadAfterUpdate` : pose `reloadTwitchTabs`, attend 500 ms puis
     `chrome.runtime.reload()`.
2. `src/background.js` : importe `updater.js` via `importScripts`. Alarme
   `twab-update-check` toutes les 6 h (`chrome.alarms`), vérification à
   l'installation, au démarrage, à l'ouverture d'une page Twitch (throttle
   10 min) et à la fin de l'écriture ; pastille orange **MAJ** sur l'icône
   (`chrome.action`), notification Windows une fois par version
   (`chrome.notifications`, clic → ouvre `src/update.html`). Après
   rechargement, le service worker recharge les onglets Twitch ouverts si le
   drapeau `reloadTwitchTabs` est posé.
3. `src/popup.html/.js/.css` : bandeau **Mises à jour** en haut du popup avec
   l'état (à jour / version disponible / erreur), le bouton **Mettre à jour**
   (dès qu'une version est disponible) et **Vérifier les mises à jour** pour
   forcer la vérification sans attendre. Le popup ouvre aussi la vérification
   immédiatement (throttle 60 s) et signale le résultat au service worker.
4. `src/update.html` + `src/update.js` : page ouverte par la notification, même
   logique, renvoie l'onglet vers Twitch après la mise à jour.
5. `manifest.json` : version 1.2.17, permissions `alarms` et `notifications`,
   hôtes `https://api.github.com/*`,
   `https://github.com/redd1213/twitch-clean/*`,
   `https://*.githubusercontent.com/*` (téléchargement des assets).
6. `make-zip.ps1` (INSTALL.txt) et README mis à jour.

**Limites connues** : `showDirectoryPicker` exige Brave/Chrome récent
(`minimum_chrome_version` 111) et un geste utilisateur ; après un redémarrage
du navigateur, Brave peut redemander l'autorisation d'écriture (« Autoriser »)
une fois. La mise à jour en un clic ne fonctionne que si l'extension a été
chargée depuis le dossier choisi. Les tests `[14]` à `[16]` couvrent les
versions, le parsing de Release, l'extraction ZIP, les chemins sûrs,
`applyUpdate` et le refus d'un ZIP étranger.

### 2 ter.18 Pod publicitaire servi à toutes les sessions : anti-matraquage et logs groupés (1.2.18)

**Constat (logs 31/12 18:55, `mynthos`)** : à 18:55:34,
Twitch a servi un pod de 30 s (16 segments) à **toutes** les sessions et à
tous les types de lecteur. L'extension relançait une recherche complète à
chaque poll (~2 s) : 10 tokens + 10 encodings + 8 variantes ≈ 28 requêtes
Twitch par poll, et 8 lignes `X : flux encore publicitaire` toutes les 2 s
(soit ~200 requêtes et ~60 lignes en 15 s). À 18:55:45, aucune session propre
n'existait et la playlist contenait 16 segments pub + au moins un live : repli
« écran noir (16 segment(s), 30 s) ». Ce n'est pas un changement de Twitch :
c'est le cas prévu où toutes les sessions sont publicitaires pendant un pod.

**Correctifs** :
1. **Backoff pendant un pod** : `retryFailures[key]` compte les échecs
   consécutifs d'une variante ; le délai avant la recherche suivante vaut
   `min(retryMaxCooldownMs, retryCooldownMs * échecs)` = 1 s, 2 s, 3 s max
   (`retryMaxCooldownMs` = 3000). Réinitialisé dès qu'une variante est propre
   (`sourceCache`, `hasAds` faux, session de secours trouvée).
2. **Sous-ensemble de types en rotation** : après le 1er échec complet (tous
   les `playerTypes`), `getCleanBackup` n'interroge plus que `retryTypeCount`
   (4) types parmi `retryPlayerTypes` (`site`, `popout`, `embed`, `dashboard`,
   `channel_home_live`, `frontpage`), avec un décalage
   `((round - 1) * 4) % 6` d'une tentative à l'autre (site/popout/embed/dashboard
   puis channel_home_live/frontpage/site/popout, etc.). Une session propre
   fraîche étant propre pour n'importe quel type une fois le pod fini, la
   bascule reste ≤ ~3 s tout en divisant les requêtes par ~2,5. Les 10 types
   restent testés au démarrage et à la première détection de pub.
3. **Logs groupés et limités** : plus de ligne par type dans
   `tryCleanEncodings` / `tryCleanBackup` (les compteurs sont passés dans un
   objet `stats`). `getCleanBackup` émet un seul bilan
   `recherche session propre : N type(s) testé(s), M encore publicitaire(s) (tentative K)`
   au plus une fois toutes les 10 s par chaîne (`backupLogAt`) ; la recherche
   racine émet un bilan par vague
   `encodings : M type(s) encore publicitaire(s), vague K`.
4. Test `[17]` : backoff 50/100/150 ms, sous-ensemble `site,popout` →
   `embed,site` → `popout,embed`, un seul log de bilan et aucune ligne par type.

### 2 ter.19 Zéro segment pub téléchargé : strip inconditionnel + piste proxy écartée (1.2.19)

**Constat (logs 01/01/2027, v1.2.18, `defendintelligence`)** : les pods de 15 s
sont servis à toutes les sessions ; quand la playlist ne contient que des
segments pub (pré-roll ou fenêtre mid-roll sans `,live`), `applyStrip` renvoyait
`null` (garde `hasLiveSegments`) et la **playlist pub d'origine** était servie au
lecteur : les segments pub étaient donc réellement téléchargés et joués (son
coupé, écran noir par-dessus). C'était le dernier cas où la pub arrivait dans le
navigateur.

**Piste « proxy » étudiée et écartée** (inspirée de TTV LOL PRO 2.6.3) :
- principe : PAC `chrome.proxy` routant `gql.twitch.tv`, `usher.ttvnw.net`,
  playlists et Vidéo Weaver via un proxy HTTP situé dans un pays sans pub ;
- tests réels le 01/01/2027 : le proxy public `chromium.api.cdn-perfprod.com:2023`
  (et `firefox...`) accepte bien `CONNECT` mais sort en **CH, IS, LU, RO, HU,
  DK, FR, SC, UA, BE** (jamais RU) ; token et playlist via proxy restent
  `show_ads:true` avec exactement les mêmes segments pub. Les proxies de
  playlists publics testés (`lb-eu*`, `lb-na/as/sa.cdn-perfprod.com`,
  `eu/eu2/as.luminous.dev`) sont hors service : timeout, 403 ou 500 ;
- Twitch vérifie désormais l'IP aussi sur les requêtes de playlist
  (TTV LOL PRO #443, confirmé par le mainteneur de Luminous TTV) : un proxy
  n'est utile que s'il sort réellement d'un pays sans publicité ;
- conclusion : sans proxy privé (payant, externe, à maintenir), aucune plus-value
  et ajout de permissions `proxy` (+ `webRequest` pour l'auth) inutile.
  L'extension reste 100 % locale. Les tests `probe-sessions` / `probe-tokens` /
  `monitor-midroll` ont aussi confirmé qu'en dehors des pods, `site/web` prend
  le pré-roll mais la plupart des autres types de lecteur obtiennent une session
  propre 1080p — ce que fait déjà `getCleanEncodings`.

**Correctif** :
1. `applyStrip` n'exige plus `hasLiveSegments` : une playlist 100 % pub est
   traitée comme les autres. `stripPlaylist` marque chaque URL de segment pub
   (clé absolue et brute), supprime les lignes `EXT-X-TWITCH-PREFETCH` et
   neutralise les URLs de tracking `X-TV-TWITCH-AD-URL` /
   `CLICK-TRACKING-URL`. Le hook `fetch` (page et worker) répond alors le
   filler local (`adFiller`, MP4 d'init muet) pour tout segment pub : **aucun
   octet de pub n'est téléchargé**. La playlist garde ses `#EXTINF`,
   `MEDIA-SEQUENCE` et sa durée : le lecteur avance sur le filler noir pendant
   la coupure puis reprend le direct dès que Twitch renvoie des segments
   `,live`. `onStrip(duration)` est appelé avec la durée du pod lue dans
   `DURATION=` du `DATERANGE` (pastille « Publicité neutralisée — reprise dans
   N s »).
2. Le saut de mid-roll (option, désactivé par défaut) reste prioritaire quand
   un bloc pub est suivi de `,live` ; le strip ne sert que si le saut échoue ou
   est désactivé.
3. Tests : `[6 bis]` vérifie qu'une playlist 100 % pub (avec `PREFETCH`) voit
   ses segments marqués, le `PREFETCH` retiré, `onStrip(30)` appelé, le filler
   servi ; `[18]` simule le hook fetch et vérifie qu'aucun des 3 segments pub
   ne part sur le réseau (3 fillers 200, 0 requête réseau).

**Validation réelle (01/01/2027, Chromium)** : `src/hls.js` injecté dans un
onglet `twitch.tv/defendintelligence` avant le démarrage du lecteur. Twitch a
servi un pré-roll de 30 s à **10/10** types de lecteur (`aucune session propre
au demarrage`) : playlist 100 % pub (4 puis 16 segments) → log
`pub remplacée par un écran noir (16 segment(s), 30 s)` ; le lecteur a avancé
sur le filler (currentTime 0 → 34 s sans blocage), puis le direct 1280×720
s'est affiché normalement (pixels non noirs, `paused:false`). Aucun écran
bloqué, aucun segment pub joué.

**Limite / rollback** : en cas de lecteur bloqué sur une fenêtre 100 % pub
(écran noir permanent), désactiver « Écran noir » dans le popup renvoie au
comportement précédent (playlist d'origine, pub jouée son coupé) — aucune
Release n'est publiée sans test réel de l'utilisateur.

## 3. Sécurité
- **Pas de code distant** : aucun `eval` de contenu réseau. Le code injecté dans
  le worker est généré à partir du code de l'extension (`Function.prototype.toString`),
  jamais de données utilisateur.
- **Pas de XSS** : les logs sont affichés via `textContent`, jamais `innerHTML`.
- **CSP MV3** respectée : worker créé depuis un blob local, pas d'origine distante.
- **Surface d'attaque** : l'extension s'injecte en `world: "MAIN"`, donc partage
  le contexte JS de la page. C'est indispensable pour détourner `Worker`/`fetch`.
  Une page Twitch compromise pourrait lire les logs postés sur `window` (noms de
  chaînes, statuts HTTP) — pas de secret.
- **En-têtes sensibles** : depuis la 1.2.20, `authorization` et
  `client-integrity` ne sont **plus capturés du tout** (ni stockés, ni rejoués).
  Seuls `client-id`, `client-version`, `client-session-id` et `x-device-id` sont
  mémorisés en mémoire de page pour le token de secours. Jamais persistés, jamais
  loggés (on ne logge que les noms d'en-têtes).

## 4. Vie privée

- Aucune télémétrie, aucun serveur tiers.
- Stockage local : réglages + 60 dernières lignes de log (nom de chaîne inclus).
- Effacé à la désinstallation de l'extension.

## 5. Tests

```
node test/worker-hook.test.js
[1] pub remplacée : true
[2] playlist saine intacte : true
[3] token 403 -> repli propre : true
[4] segment ignoré : true
[5] manifeste live rafraîchi : true
[6] strip : segment pub remplace par un filler : true
[7] encodings propres substitues : true
[8] midroll : session fraiche utilisee : true
[9 bis] racine : session 360p refusee, source conservee : true
[9 ter] racine : 1440p -> 1080p propre accepte : true
[9 quater] racine : session propre reutilisee (cache) : true
[9 quinquies] racine : session de secours reutilisee (pas de nouveau pre-roll) : true
[9 sexies] racine : session 360p propre acceptee en dernier recours : true
[6 bis] playlist 100% pub : segments remplaces par le filler local : true
[9 septies] racine : secours expire vite -> session propre recuperee : true
[9 octies] racine : 2e vague apres 1re vague 100% pub : true
[10] variante : nouvelle recherche apres le delai de retry : true
[11] marqueur pub residuel + segments live : session propre : true
[12] skip mid-roll : bloc pub retire, direct conserve : true
[13] recherche en arriere-plan : poll rapide puis session propre : true
[9] variante : pas de melange de sessions : true
[14] updater : versions, Release, ZIP et chemins surs : true
[15] applyUpdate : telechargement, filtrage, manifest en dernier : true
[16] applyUpdate : ZIP etranger refuse sans rien ecrire : true
[17] anti-matraquage : backoff 1-2-3 s, types en rotation, log unique : true
[18] 100% pub : aucun segment pub sur le reseau (filler local) : true
[19] updater : erreur reseau, empreinte SHA-256 et version ZIP verifiees : true
[20] worker : Request/URL interceptes + config a chaud : true
[21] codec different refuse en correspondance exacte : true
[22] interrupteur maitre : SSAI coupe + ruleset DNR + permissions reduites : true
```

Ce que les tests ne couvrent pas : le comportement réel du worker Twitch, les
vrais marqueurs publicitaires, la validité du header d'intégrité, le rendu du
lecteur. Ces points ne sont vérifiables que dans le navigateur.

## 6. Limites connues (non corrigées)

1. **Détection heuristique** : si Twitch change ses marqueurs M3U8, plus aucune
   pub n'est détectée. Les logs permettent de l'identifier (aucun
   `pub détectée`).
2. **Tokens de secours** : Twitch peut exiger un header `Client-Integrity` lié à
   la requête d'origine ; il n'est volontairement pas rejoué (risque de pub
   ciblée/403), les types concernés peuvent donc renvoyer 403 sans repli propre.
3. **Retour de pub** : pas de rechargement du lecteur en fin de pub (contrairement
   à vaft), donc un possible saut/buffer de quelques secondes au retour.
4. **Embeds** : non couverts (`all_frames` désactivé).
5. **API non stable** : la technique peut cesser de fonctionner du jour au
   lendemain ; le repli (mute + blocage réseau) reste fonctionnel.

## 7. Recommandations avant publication

1. ~~Réduire `host_permissions` au strict nécessaire.~~ Fait en 1.2.20 (4 entrées).
2. Retirer `test/`, `make-icons.ps1` du paquet (le ZIP ne les inclut déjà pas).
3. Ajouter une politique de confidentialité (logs locaux, aucun envoi).
4. Versionner et documenter la technique (CGU Twitch).
5. Envisager un `all_frames` contrôlé pour les embeds.

---

## 8. Audit v1.2.20 — constats et corrections

Méthode : revue de code en lecture seule de la v1.2.19, contrôles automatiques
(`node --check` sur 8 fichiers, validation `manifest.json`/`rules/ads.json`,
grep `eval`/`innerHTML`/`document.write`/`postMessage('*')`/`http://`/TODO,
`verify-checksums.ps1`, 26 tests Node), puis corrections et nouveaux tests.

### Synthèse des constats

| # | Gravité | Constat (v1.2.19) | État v1.2.20 |
| --- | --- | --- | --- |
| 1 | Moyenne | « Activer le bloqueur » n'arrêtait ni `hls.js` (SSAI/strip/worker) ni les règles DNR ; seul `data-twab-vaft-off` était lu | Corrigé : `data-twab-disabled` lu par `hls.js` (`isVaftDisabled`/`isMasterDisabled`), règles DNR désactivées par `background.js` (`disableRulesetIds`/`enableRulesetIds`), config poussée aux workers existants |
| 2 | Moyenne | Échec réseau de mise à jour testé après `!info.available` → affiché « À jour » au lieu de l'erreur | Corrigé : `if (info.error) throw` avant `if (!info.available)` ; popup priorise l'erreur |
| 3 | Moyenne | Hook `self.fetch` du worker seulement pour les URLs `string` ; `fetch(Request)`/`fetch(URL)` échappait à l'interception | Corrigé : `inputUrl()` (string / `Request.url` / `URL.href`) dans le worker et la page ; test `[20]` |
| 4 | Moyenne | Réglages figés dans le worker + course au démarrage (`chrome.storage.local.get` asynchrone) | Corrigé : `broadcastConfig()` sur mutation des attributs `data-twab-*` (message `__twabCfg` → `Object.assign(cfg, ...)`), cache synchrone `localStorage` dans `isolated.js` ; test `[20]` |
| 5 | Faible/moyen | Badge `MAJ` global masqué sur les onglets Twitch par le badge par onglet (`tabId` prime) | Corrigé : `applyTabBadge()` recalcule chaque onglet connu à partir de `updateAvailable` |
| 6 | Faible | Popup sur onglet non-Twitch : `tab.url` absent sans permission `tabs` → « Scripts : inactifs » + bouton Injecter inutile | Corrigé : hôte analysé via `new URL()`, message « Ouvre un onglet Twitch.tv pour tester. » |
| 7 | Moyenne (chaîne d'appro) | ZIP de mise à jour sans vérification d'intégrité ni rollback ; `.bat`/`.ps1` téléchargeaient sans contrôle | Corrigé : contrôle du `digest` SHA-256 GitHub (`crypto.subtle` côté extension, `Get-FileHash` côté scripts), version du manifeste = version de la Release, sauvegarde + rollback en cas d'échec d'écriture ; tests `[19]` ; vérifié en réel sur la Release v1.2.19 (hash et version conformes) |
| 8 | Faible | Durcissement ZIP : `:` autorisé, pas de plafond d'entrées/taille totale, `parseRelease` acceptait n'importe quel `.zip` en repli, version du ZIP non comparée | Corrigé : noms Windows interdits (`: * ? " < > |`, point/espace final), max 500 entrées, 20 Mo/fichier et 60 Mo au total, asset au nom fixe uniquement, version comparée ; test `[14]`/`[19]` |
| 9 | Faible | 15 `host_permissions` dont 10 domaines publicitaires inutiles pour des règles `block` | Corrigé : 4 entrées (`api.github.com`, dépôt, `*.githubusercontent.com`, `*.twitch.tv`) ; test `[22]` |
| 10 | Faible | `findVariant` strict : codec différent (H.264/HEVC) seulement pénalisé → risque d'erreur 3000 | Corrigé : codecs différents exclus en correspondance exacte ; test `[21]` |
| 11 | Faible | `authorization`/`client-integrity` capturés puis toujours exclus par `mainGql` (code mort + en-têtes sensibles en mémoire) | Corrigé : plus capturés ; doc mise à jour |
| 12 | Faible | `main.js` abandonnait si `<html>` absent ; code mort (`adDurationMs`, `hasLiveSegments`) ; caches `variantIndex`/`streams`/`adSegments` non purgés ; `Type` de vague non utilisé ; `spade.twitch.tv` non bloqué ; `onMessage` sans contrôle de l'expéditeur | Corrigé : attente de `<html>` par `MutationObserver` comme `isolated.js` ; code mort retiré ; `pruneCaches()` (30 min, rafraîchi pour la chaîne active, `adSegments` purgé au-delà de 400 entrées) ; `spade.twitch.tv` bloqué (règle 7) ; `twab:update-result` ignoré s'il vient d'un onglet |
| 13 | Opérationnel | Jusqu'à 10 types × 2 vagues GQL au démarrage → risque de rate-limit | Non modifié (comportement voulu pour trouver une session propre) ; atténuation existante pendant les pods (backoff 1-2-3 s) |

### Détail des correctifs notables

- **Interrupteur maître** : `background.js` écoute `chrome.storage.onChanged`
  (`enabled`) et appelle `updateEnabledRulesets` avec les bons paramètres
  (`disableRulesetIds`/`enableRulesetIds: ['ads']`) ; au démarrage du service
  worker, `syncEnabledSetting()` réapplique l'état stocké. Côté page,
  `isVaftDisabled()` renvoie vrai si `data-twab-vaft-off` **ou**
  `data-twab-disabled` ; `hls.js` n'installe pas de hook pour les nouveaux
  workers et pousse `vaftOff: true` aux workers existants. `main.js` retire la
  pastille et rend le son via son tick (700 ms). Rollback : désactiver le
  réglage dans le popup ; pour un worker déjà construit avant le changement,
  un F5 reste nécessaire (les nouveaux workers ne sont plus interceptés).
- **Badge** : `updateAvailable` global + `counts` par onglet ; tout changement
  de `updateAvailable` recalcule le texte de chaque onglet ; un compteur qui
  arrive pendant une MAJ affiche `MAJ`.
- **Updater** : `parseRelease` ne retient que l'asset `twitch-clean.zip` et
  extrait `digest` (`sha256:<64 hex>`) ; `applyUpdate` vérifie l'empreinte avant
  extraction, refuse un manifeste de version différente de `info.latest`,
  sauvegarde chaque fichier existant puis restaure en ordre inverse en cas
  d'erreur d'écriture. `unzip` limite à 500 entrées, 20 Mo par fichier, 60 Mo
  au total ; `safeEntryPath` refuse `: * ? " < > |` et les noms finissant par
  un point ou une espace.
- **Scripts Windows** : `Twitch-Clean.bat` et `Twitch-Clean-Update.ps1`
  interrogent `releases/latest` (API GitHub), exigent la présence du `digest`
  SHA-256, comparent `Get-FileHash`, vérifient que le manifeste extrait porte
  la version du tag, et copient `manifest.json` en dernier. Syntaxe des deux
  scripts validée (`[scriptblock]::Create`) ; logique API + hash + version
  validée sur la Release v1.2.19 réelle.
- **Caches** : `variantIndex` et `streams` portent un horodatage `at` ; purge
  au-delà de 30 min lors d'une requête racine, mais l'entrée de la chaîne en
  cours (variante ou stream) est rafraîchie à chaque poll pour ne jamais être
  purgée pendant une longue diffusion. `adSegments` est purgé de ses entrées
  expirées au-delà de 400 clés.

### Vérifications v1.2.20

- `node --check` : OK sur `background.js`, `updater.js`, `popup.js`, `update.js`,
  `isolated.js`, `main.js`, `hls.js`, `test/worker-hook.test.js`.
- `node test/worker-hook.test.js` : **30/30** (dont `[19]`, `[20]`, `[21]`, `[22]`).
- `verify-checksums.ps1` : 16 fichiers, `Integrite OK` après mise à jour.
- `Twitch-Clean.bat` / `Twitch-Clean-Update.ps1` : syntaxe OK.
- Validation réelle de la Release v1.2.19 via l'API : `digest` présent et
  identique au ZIP téléchargé (SHA-256), version du manifeste = tag `v1.2.19`.
- **Validation réelle en navigateur (01/01/2027, Brave 159.1.101.68,
  `--load-extension`, headless=new, profil neuf)** :
  - extension v1.2.20 chargée : `manifest.version = 1.2.20`, 4 `host_permissions` ;
  - rulesets DNR : `["ads"]` par défaut → `[]` après `chrome.storage.local.set({enabled:false})`
    → `["ads"]` après remise à `true` (les bonnes propriétés
    `disableRulesetIds`/`enableRulesetIds` fonctionnent) ;
  - `https://www.twitch.tv/directory` : style injecté, cache
    `localStorage.__twab_settings_v1` écrit (`enabled:true,…`), bascule
    `enabled:false` → attribution `data-twab-disabled` + cache mis à jour,
    retour à `true` → attribut retiré ;
  - popup ouvert sur un onglet non-Twitch : « Ouvre un onglet Twitch.tv pour
    tester. » (plus de faux « Scripts : inactifs »), `update-text` =
    « À jour (version 1.2.20). » ;
  - chaîne réelle `https://www.twitch.tv/defendintelligence` : logs
    `content script isolé prêt (v1.2.20)`, `hook window.Worker installé`,
    `moteur SSAI prêt`, 2 × `worker vidéo intercepté`, puis
    `encodings propres via site-ios (1024 ms)` ; lecture 1280×720
    (`paused:false`, 19 s sans blocage, aucune pub) ; à chaud
    `strip:false, skipMidroll:true` → `data-twab-strip-off`,
    `data-twab-skip-midroll` ; `enabled:false` → `data-twab-disabled` + rulesets
    `[]`, la vidéo continue sans mute ; retour aux réglages par défaut →
    rulesets `["ads"]`. Aucune erreur JS.
  - Rollback si besoin : désactiver « Activer le bloqueur » dans le popup (ou
    republier la v1.2.19).
