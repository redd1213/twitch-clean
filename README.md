# Twitch Clean — bloqueur de pubs Twitch

Extension Chrome / Brave (Manifest V3) qui nettoie Twitch :

- **Bloque** les domaines publicitaires et de pistage chargés par Twitch (Amazon Ads, DoubleClick, Criteo, Taboola…) et la télémétrie `spade.twitch.tv` via `declarativeNetRequest`.
- **Contourne le SSAI (expérimental)** : intercepte le Web Worker vidéo de Twitch, détecte les pubs dans le manifeste HLS et substitue une playlist « propre » obtenue avec un autre type de lecteur (`channel_home_live`, `dashboard`, `site`, `site-ios`, `frontpage`, `popout`, `embed`, `mobile_web`, `autoplay`, `picture-by-picture`).
- **Coupe le son** automatiquement dès qu'une pub est détectée et affiche une pastille « Publicité — son coupé ».
- **Écran noir (expérimental)** : si aucune source propre n'existe, les segments publicitaires sont remplacés par un filler muet (méthode « strip »).
- **Sauter les pubs mid-roll (expérimental, désactivé par défaut)** : retire le bloc pub d'une playlist quand le direct suit (MEDIA-SEQUENCE avancée), pour reprendre sans écran noir.
- **Masque** les bannières et compteurs publicitaires de l'interface.
- **Compteur** de pubs traitées par onglet (badge sur l'icône) + interrupteurs on/off dans le popup.
- **Interrupteur maître** : « Activer le bloqueur » coupé, plus rien n'agit (règles réseau désactivées, contournement SSAI, écran noir, saut de mid-roll et mute arrêtés) — sans recharger la page.
- **Mise à jour en un clic** : l'extension vérifie GitHub Releases, affiche une pastille `MAJ` et un bouton **Mettre à jour** dans le popup (ou une notification Windows), télécharge la dernière version, vérifie son empreinte SHA-256 publiée par GitHub, l'écrit dans son dossier (avec retour arrière en cas d'échec) et se recharge toute seule.

Aucune donnée ne quitte ton navigateur : tout tourne en local, pas de serveur, pas de compte.

---

## Installation dans Brave (ou Chrome)

1. Ouvre `brave://extensions` (ou `chrome://extensions`).
2. Active le **Mode développeur** (interrupteur en haut à droite).
3. Clique sur **Charger l'extension non empaquetée**.
4. Sélectionne le dossier `twitch-clean` (celui qui contient `manifest.json`).
5. Épingle l'icône, ouvre Twitch, c'est actif.

> Après une modification du code : bouton **Actualiser** sur la carte de l'extension, puis recharge l'onglet Twitch.

---

## Important : la réalité des pubs Twitch

Twitch utilise le **SSAI** (*Server-Side Ad Insertion*) : les pubs sont incrustées
dans le flux vidéo **sur les serveurs de Twitch**, avant d'arriver au navigateur.
Le segment de pub et le segment de contenu ont la même URL de CDN. Conséquence :

- un bloqueur réseau classique (uBlock, AdGuard, DNR) ne peut **pas** les retirer ;
- cette extension bloque le reste (bannières, traqueurs, pubs côté client),
  **rend les pubs silencieuses** et tente un **contournement SSAI** ;
- le contournement repose sur la technique `vaft` / TTV-AB (détournement du
  Web Worker + remplacement du manifeste M3U8). C'est la seule approche qui
  fonctionne aujourd'hui côté navigateur, mais elle est **fragile** : Twitch
  peut la casser à tout moment en changeant son API.

> **Piste proxy écartée (analysée en 1.2.19)** : router les requêtes Twitch via
> un proxy situé dans un pays sans publicité (méthode TTV LOL PRO, permission
> `proxy` + PAC). Testé le 01/01/2027 : le proxy public `cdn-perfprod.com`
> sort en Suisse, Islande, Roumanie, Hongrie, etc. — des pays où Twitch sert
> des pubs — donc le flux proxyé reste publicitaire ; les proxies de playlists
> publics (`lb-eu*.cdn-perfprod.com`, `luminous.dev`) sont hors service
> (timeout/403/500) ; et Twitch vérifie désormais l'IP aussi sur les requêtes
> de playlist (TTV LOL PRO #443). Cette méthode n'apporterait rien sans proxy
> privé dans un pays réellement sans pub, avec un coût et une fiabilité
> aléatoires. L'extension reste donc **100 % locale**, sans permission `proxy`.

### Le mode agressif (contournement SSAI)

Activé par défaut. Fonctionnement :

1. `src/hls.js` remplace `window.Worker` avant le chargement du lecteur.
2. Le worker vidéo est reconstruit avec un hook `fetch` qui voit les `.m3u8`.
3. **Dès le manifeste racine** (liste des variantes), l'extension demande un
   **token anonyme** `PlaybackAccessToken` avec un autre `playerType`, récupère
   le manifeste correspondant, et vérifie qu'une de ses variantes est propre.
   (Les en-têtes sensibles `authorization` et `client-integrity` de la page ne
   sont **jamais** capturés ni rejoués : seuls `client-id`, `client-version`,
   `client-session-id` et `x-device-id` sont réutilisés pour le token de secours.)
4. Si oui, **tout le manifeste racine est remplacé** par celui de la session
   propre : le lecteur ne voit qu'une seule session, donc plus de mélange de
   variantes entre deux sessions (ce mélange provoquait l'**erreur 4000**).
   Types interrogés en parallèle : `channel_home_live`, `dashboard`, `site`,
   `site-ios` (playerType `site` + plateforme `ios`), `frontpage`, `popout`,
   `embed`, `mobile_web`, `autoplay` (plateforme `android`),
   `picture-by-picture`. Une playlist dont tous les segments sont `,live` est
   propre même si Twitch y laisse un marqueur `twitch-stitched-ad` résiduel.
   On privilégie une
   session propre qui couvre au moins **min(qualité source, 720p)** : un flux
   1440p peut basculer sur une session propre 1080p (les sessions anonymes
   plafonnent à 1080p). Si aucune session propre ≥ 720p n'existe (toutes
   publicitaires sauf `autoplay`/`picture-by-picture` en 360p), la meilleure
   session propre basse qualité est retenue **en dernier recours** plutôt que
   de laisser le flux bloqué.
   La session propre trouvée est réutilisée pendant 2 min pour les requêtes
   racine suivantes (le lecteur redemande parfois les encodings au démarrage :
   sans ce cache, il pouvait basculer propre → pub → propre et rester bloqué
   en chargement).
   La recherche est retentée (2 vagues dans le même budget) quand Twitch sert
   un pré-roll à toutes les sessions à cet instant précis. Si aucune session
   propre n'est trouvée, la session d'origine est mise en cache **5 s** seulement
   (assez pour ne pas marteler Twitch, assez court pour retenter vite dès que
   Twitch redistribue des sessions propres) : les segments pub de cette session
   sont neutralisés par le filler local (aucun segment pub téléchargé), puis la
   requête racine suivante récupère une session propre. Si aucune
   source propre n'est trouvée au niveau variante, l'extension passe au repli
   ci-dessous.
5. **Pendant une pub (pré-roll ou mid-roll)** : une pub est attachée à la
   **session** en cours, pas au flux. Vérifié en direct pendant un mid-roll :
   une session fraîche est propre pour tous les types. L'extension cherche donc
   une nouvelle session propre et, si elle en trouve une, renvoie sa variante
   (même résolution **et même codec** pour éviter les erreurs 3000/4000), ce
   qui **coupe le mid-roll** (même un mid-roll annoncé à 180 s).
   Si aucune session propre n'est trouvée, la recherche est relancée avec un
   délai progressif (`retryCooldownMs` = 1 s, puis 2 s, puis 3 s maximum via
   `retryMaxCooldownMs`). Après le premier échec complet (les 10 types testés),
   les tentatives suivantes n'interrogent plus qu'un sous-ensemble de
   `retryPlayerTypes` (`site`, `popout`, `embed`, `dashboard`,
   `channel_home_live`, `frontpage`), 4 types en rotation (`retryTypeCount`) :
   pendant un pod où Twitch sert de la pub à toutes les sessions, cela divise
   les requêtes par ~2,5 et évite un HTTP 429/403. Pour ne pas bloquer le
   lecteur pendant une coupure où toutes les sessions sont publicitaires,
   l'attente sur un poll est limitée à **800 ms** (`backupSoftMs`) : la
   recherche continue en arrière-plan et le poll suivant (toutes les ~2 s)
   utilise la session propre dès qu'elle est trouvée. Ensuite, repli sur le
   saut de pod ou le strip ci-dessous.
6. Si aucune source propre n'est trouvée, trois cas :
   - **Sauter les pubs mid-roll activé (expérimental, désactivé par défaut)** :
     si la playlist contient un bloc de segments pub suivi de segments live,
     le bloc pub est retiré, `MEDIA-SEQUENCE` et `EXT-X-TWITCH-ELAPSED-SECS`
     sont avancés d'autant, les marqueurs `twitch-stitched-ad` / `ad-quartile`
     / `maf-ad` et les `PREFETCH` sont supprimés, et les URLs pub retirées sont
     marquées pour que le worker réponde par le filler si le lecteur les
     redemande. La lecture reprend directement sur le direct. Si aucun segment
     live ne suit le bloc pub (pré-roll pur, fenêtre 100 % pub), le saut n'est
     pas appliqué et le repli ci-dessous s'applique.
   - **Écran noir activé (défaut)** : les segments dont le `#EXTINF` ne contient
     pas `,live` sont marqués comme publicitaires, et leurs `fetch` renvoient un
     filler muet au lieu de la pub, **y compris dans une playlist 100 % pub**
     (pré-roll ou fenêtre mid-roll sans `,live`). Aucun segment publicitaire
     n'est donc téléchargé ; la timeline HLS reste intacte (mêmes `#EXTINF`,
     même `MEDIA-SEQUENCE`), le lecteur avance sur le filler noir puis reprend
     le direct dès qu'il revient. La pastille affiche alors « Publicité
     neutralisée — reprise dans N s », pour ne pas confondre avec un chargement
     bloqué. Les lignes `PREFETCH` sont supprimées pour éviter tout préchargement
     de pub.
   - **Écran noir désactivé** : la playlist d'origine est laissée intacte (la pub
     est téléchargée et jouée, mais le son est coupé par `main.js`).

Le hash GQL est récupéré directement sur les requêtes de la page (pas de hash
codé en dur qui périme), avec un hash de secours.

**Si la lecture devient instable** (écran noir, coupures) : désactive
« Contournement SSAI » dans le popup. Le blocage réseau, le masquage et le mute
restent actifs.

**Mise à jour en un clic (sans store, sans .bat)** : `src/updater.js` interroge
l'API GitHub (`releases/latest`) à l'ouverture du popup, au démarrage de Brave,
à l'ouverture d'une page Twitch (au plus une fois toutes les 10 min en
arrière-plan) et toutes les 6 h via `chrome.alarms`. Si une version plus
récente existe : pastille **MAJ** sur l'icône, notification Windows « Mise à
jour X disponible — cliquez ici » (ouvre `src/update.html`) et bandeau dans le
popup avec le bouton **Mettre à jour** (le bouton **Vérifier les mises à jour**
force la vérification immédiate sans attendre).
Au clic : l'extension demande **une seule fois** le dossier TwitchClean (celui
qui contient `manifest.json`, mémorisé ensuite dans IndexedDB), récupère la
Release via l'API GitHub, **vérifie l'empreinte SHA-256 du ZIP** fournie par
GitHub (`digest` de l'asset `twitch-clean.zip`), télécharge le ZIP, l'extrait
(décompression `DecompressionStream`, CRC vérifié, nombre et taille des
entrées plafonnés, chemins filtrés contre le Zip Slip et les noms Windows
interdits, seuls `manifest.json`, `INSTALL.txt`, `src`, `rules`, `icons` sont
écrits), vérifie que la version du manifeste embarqué correspond à la Release,
sauvegarde les anciens fichiers et **revient en arrière** si une écriture
échoue, `manifest.json` en dernier, puis appelle `chrome.runtime.reload()`.
Une panne réseau est affichée comme une erreur (jamais comme « À jour »). Le
service worker recharge alors les onglets Twitch ouverts pour injecter le
nouveau code. En cas de refus du dossier ou de téléchargement bloqué, un
message d'erreur s'affiche dans le popup et la version actuelle reste intacte.

**Mise à jour (un double-clic)** : `Twitch-Clean.bat` interroge l'API GitHub,
télécharge `twitch-clean.zip` depuis [GitHub](https://github.com/redd1213/twitch-clean/releases/latest),
**vérifie son empreinte SHA-256 et la version du manifeste**, remplace les
fichiers dans `%LOCALAPPDATA%\TwitchClean` (`manifest.json` en dernier), et
l'extension se recharge d'elle-même à la prochaine page Twitch (sinon :
Actualiser dans `brave://extensions`).

**Mises à jour automatiques** : le script installe une tâche planifiée Windows
`TwitchCleanUpdate` (toutes les heures, silencieuse) qui lance
`%LOCALAPPDATA%\TwitchClean\Twitch-Clean-Update.ps1`. Elle interroge l'API
GitHub, vérifie l'empreinte SHA-256 du ZIP et la version, télécharge la
dernière Release si la version a changé, remplace `src`, `rules`, `icons`,
`INSTALL.txt`, `Twitch-Clean-Update.ps1` puis `manifest.json` en dernier, et
l'extension se recharge seule via `background.js` à la prochaine page Twitch
(sinon bouton Actualiser dans `brave://extensions`). Journal :
`%LOCALAPPDATA%\TwitchClean\update.log`.

**Si Windows bloque `Twitch-Clean.bat`** (« fichier potentiellement dangereux »,
« accès refusé ») : télécharge `Twitch-Clean.txt` depuis la Release et
**renomme-le en `Twitch-Clean.bat`** (clic droit → Renommer). Comme ce fichier
n'est pas marqué comme téléchargé par Windows, il s'exécute sans blocage.
Garde-le ensuite : chaque mise à jour = un double-clic dessus.

Pour diagnostiquer : F12 → Console, filtre `Twitch Clean`. Messages possibles :

| Journal | Signification |
| --- | --- |
| `hook window.Worker installé` | le hook est en place |
| `worker vidéo intercepté` | le worker Twitch a bien été reconstruit |
| `encodings capturés (<canal>)` | la playlist racine a été vue |
| `encodings : N type(s) encore publicitaire(s), vague K` | bilan d'une vague de recherche au démarrage (un seul log) |
| `recherche session propre : N type(s) testé(s), M encore publicitaire(s)` | bilan d'une recherche pendant une pub, au plus un toutes les 10 s |
| `encodings propres via popout (N ms)` | le manifeste racine propre a été substitué (voie normale) |
| `aucune session propre au demarrage` | toutes les sessions ont le pré-roll : écran noir le temps qu'il passe |
| `pub détectée (<canal>, <résolution>)` | un manifeste publicitaire a été identifié |
| `source propre trouvée via popout` | la substitution au niveau variante a réussi |
| `token site : HTTP 403` | Twitch refuse le token de secours (intégrité) |
| `pub remplacée par un écran noir` | aucun flux propre : les segments pub sont neutralisés |
| `pub sautée : bloc de N segment(s) retiré` | option « Sauter les pubs mid-roll » : bloc pub retiré, direct conservé |
| `aucune source propre` | tous les types de lecteur renvoient de la pub |

Si tu vois `hook ... installé` mais **pas** `worker vidéo intercepté`,
c'est que Twitch charge ses playlists autre part : envoie-moi les lignes
`[Twitch Clean]` de la console, j'adapte le hook.

### Régler Brave d'abord (gratuit et souvent suffisant)

1. Clique sur le **lion Brave** dans la barre d'adresse, sur twitch.tv.
2. Mets **Boucliers : Agressif**.
3. Vérifie que le site n'est pas en pause (« Boucliers désactivés »).
4. `brave://settings/shields` → filtres supplémentaires activés.
5. Brave bloque les pubs Twitch par défaut depuis 2025 : si tu en vois encore,
   c'est presque toujours un Bouclier en pause ou un Brave trop ancien
   (`brave://settings/help` pour mettre à jour).

Le seul inconvénient du blocage natif : le lecteur peut se figer quelques
secondes au moment de la coupure.

---

## Pour aller plus loin (sauter la pub vidéo)

Ces projets remplacent le flux publicitaire par un flux propre. Efficaces, mais
ils cassent régulièrement quand Twitch change son API (course à l'armement) :

- **TTV LOL PRO** (extension navigateur, approche par proxy)
- **TwitchAdblock** (interception du worker HLS + token de secours)
- **uBlock Origin** + filtre Twitch sur Firefox (plus simple sur Firefox que sur Chromium)
- **AdGuard** (version payante, filtres Twitch)

À savoir : c'est contraire aux CGU de Twitch, et aucun de ces outils n'est garanti
dans le temps.

---

## Structure du projet

```
twitch-clean/
├── manifest.json        # Configuration MV3
├── rules/ads.json        # Règles de blocage réseau (DNR)
├── src/
│   ├── background.js     # Service worker : badge, compteur, veille des mises à jour
│   ├── isolated.js       # Monde isolé : réglages on/off, CSS, compteur
│   ├── main.js           # Monde page : détection pub, mute, pastille
│   ├── hls.js            # Monde page : hook Worker + substitution M3U8 (SSAI)
│   ├── updater.js        # Mise à jour en un clic (GitHub Release, ZIP, dossier)
│   ├── update.html/.js   # Page ouverte par la notification de mise à jour
│   ├── popup.html/.css/.js
├── icons/                # 16/32/48/128 px
├── test/
│   └── worker-hook.test.js  # Simulation Node du hook worker (M3U8)
└── make-icons.ps1        # Régénère les icônes (PowerShell + System.Drawing)
```

## Tests

```bash
node test/worker-hook.test.js
```

Le test simule un worker Twitch : il vérifie que les encodings passent intacts,
qu'une playlist contenant `stitched-ad` est bien remplacée par la playlist de
secours propre, qu'une playlist saine n'est jamais modifiée, que le manifeste
live est rafraîchi à chaque poll, que les segments pub sont bien identifiés
et remplacés par le filler (test 6), que même une playlist 100 % pub ne laisse
partir aucun segment pub sur le réseau (tests 6 bis et 18), le saut de mid-roll
(test 12), la mise à jour en un clic (tests 14 à 16 : versions, Release GitHub,
ZIP, chemins sûrs, `applyUpdate` avec `manifest.json` écrit en dernier et ZIP
étranger refusé), l'anti-matraquage pendant un pod (test 17 : backoff 1-2-3 s,
types en rotation, log unique), la vérification d'erreur réseau / SHA-256 /
version du ZIP (test 19), l'interception `fetch(Request)` / `fetch(URL)` et la
mise à jour à chaud des réglages du worker (test 20), le refus d'un codec
différent en correspondance exacte (test 21) et l'interrupteur maître avec les
permissions réduites (test 22). Total : **30 tests**.

## Nouveautés v1.2.20 (suite à audit)

- **« Activer le bloqueur » est un vrai interrupteur maître** : désactive le
  ruleset DNR `ads` dans `background.js`, coupe le contournement SSAI, le strip,
  le saut de mid-roll et le mute ; réversible sans F5 pour la partie page.
- **Contournement SSAI** : `fetch(Request)` et `fetch(URL)` sont désormais
  interceptés comme les URLs sous forme de chaîne (worker et page).
- **Réglages à chaud** : changer « Écran noir », « Sauter les mid-roll »,
  « Contournement SSAI » ou le bloqueur dans le popup s'applique aux workers
  vidéo déjà en cours (plus besoin de F5) ; au démarrage, les réglages sont
  appliqués de façon synchrone (cache `localStorage` sur l'origine Twitch).
- **Mise à jour** : erreur réseau correctement remontée, vérification de
  l'empreinte SHA-256 publiée par GitHub, contrôle de la version du ZIP,
  sauvegarde/rollback en cas d'échec d'écriture, plafond d'entrées et de taille
  du ZIP, rejet des noms Windows ambiguës (`:`, `*`, `?`, `"`, `<`, `>`, `|`,
  point/espace final). `Twitch-Clean.bat` et `Twitch-Clean-Update.ps1`
  vérifient aussi l'empreinte SHA-256 et la version de la Release.
- **Corrigé** : plus de faux « À jour » quand GitHub est injoignable ; la
  pastille `MAJ` n'est plus masquée par le compteur sur les onglets Twitch ;
  le popup reconnaît un onglet non-Twitch sans permission `tabs` ; un codec
  différent à résolution égale n'est plus accepté (évite les erreurs de
  décodage 3000) ; `authorization` et `client-integrity` ne sont plus capturés ;
  purge des index de chaînes quittées (30 min) sans toucher à la chaîne active ;
  code mort retiré ; `main.js` attend `<html>` si nécessaire ; `spade.twitch.tv`
  bloqué ; événements internes du worker non propagés au code Twitch.
- **Permissions réduites** : `host_permissions` passe de 15 entrées à 4
  (`api.github.com`, dépôt GitHub, `*.githubusercontent.com`, `*.twitch.tv`).
  Les règles DNR `block` ne nécessitent pas de permission d'hôte pour les
  domaines publicitaires.

## Personnaliser le blocage

Ajoute des domaines dans `rules/ads.json` (format `declarativeNetRequest`) :

```json
{
  "id": 100,
  "priority": 2,
  "action": { "type": "block" },
  "condition": {
    "requestDomains": ["exemple-pub.com"],
    "initiatorDomains": ["twitch.tv"],
    "resourceTypes": ["script", "image", "xmlhttprequest", "sub_frame", "media", "ping", "other"]
  }
}
```

Les identifiants doivent être uniques. `initiatorDomains` limite le blocage aux
pages Twitch (donc pas de casse sur les autres sites).

## Vérifier l'intégrité des fichiers

`CHECKSUMS.sha256` contient l'empreinte SHA-256 des 16 fichiers qui composent
réellement l'extension (manifest, règles, scripts, popup, icônes).

Vérification :

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\verify-checksums.ps1
```

Sortie attendue : `Integrite OK : aucune modification detectee.`

Le script signale trois cas : fichier **modifié**, fichier **manquant**, fichier
**non suivi** (ajouté après la génération).

Après une modification volontaire du code, régénère le fichier :

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\verify-checksums.ps1 -Update
```

> Limite importante : un fichier de checksums placé à côté du code peut être
> régénéré par quelqu'un qui modifie le code. C'est un outil de **détection
> d'altération accidentelle ou silencieuse**, pas une preuve absolue. Pour une
> vraie garantie, conserve une copie de `CHECKSUMS.sha256` **ailleurs** (autre
> disque, note papier, dépôt séparé) et compare.

## Désinstaller

`brave://extensions` → **Supprimer** sur la carte Twitch Clean.
