# Twitch Clean

Extension **Brave / Chrome / Edge** (non empaquetée) qui bloque les pubs et traqueurs liés à Twitch, coupe le son pendant les écrans publicitaires et contourne les pubs SSAI quand une source propre est disponible.

> Extension locale et gratuite, non publiée sur un store. Aucune donnée n'est envoyée.

## Installation (une seule fois)

1. Télécharge le script d'installation :
   - **[Twitch-Clean.txt](https://github.com/redd1213/twitch-clean/releases/latest/download/Twitch-Clean.txt)** (recommandé : Brave/Windows ne le bloque pas) → renomme-le en `Twitch-Clean.bat`, **ou**
   - **[Twitch-Clean.bat](https://github.com/redd1213/twitch-clean/releases/latest/download/Twitch-Clean.bat)** (si Windows l'autorise), ou le [ZIP complet](https://github.com/redd1213/twitch-clean/releases/latest/download/twitch-clean.zip).
2. Double-clique sur `Twitch-Clean.bat` : il télécharge la dernière version dans `%LOCALAPPDATA%\TwitchClean`, active les mises à jour automatiques et ouvre le dossier.
3. Ouvre `brave://extensions` (ou `chrome://extensions` / `edge://extensions`).
4. Active le **Mode développeur** (en haut à droite).
5. Clique **Charger l'extension non empaquetée** et choisis le dossier `%LOCALAPPDATA%\TwitchClean`.
6. Va sur [twitch.tv](https://www.twitch.tv/) et recharge la page (F5).

## Mise à jour (automatique, rien à faire)

Le script installe une tâche planifiée Windows **`TwitchCleanUpdate`** (vérification silencieuse toutes les heures, sans droits administrateur). Quand une nouvelle version est publiée :

- les fichiers sont remplacés automatiquement dans `%LOCALAPPDATA%\TwitchClean` ;
- l'extension se recharge d'elle-même à la prochaine page Twitch (sinon **Actualiser** dans `brave://extensions` puis F5).

Journal des mises à jour : `%LOCALAPPDATA%\TwitchClean\update.log`.
Mise à jour manuelle possible à tout moment : double-clique sur `Twitch-Clean.bat`.

Si Windows bloque `Twitch-Clean.bat` (« fichier potentiellement dangereux » / « accès refusé ») : télécharge `Twitch-Clean.txt` depuis la Release et renomme-le en `Twitch-Clean.bat` (clic droit → Renommer). Le fichier n'est alors pas marqué comme téléchargé et s'exécute sans blocage.

## Mise à jour en un clic (sans `.bat`, ni tâche planifiée)

Si le script ne peut pas être lancé (Windows bloque le `.bat` ou la tâche planifiée), pas besoin de store : l'extension se met à jour elle-même.

1. Quand une version plus récente est publiée, une pastille **MAJ** apparaît sur l'icône, une notification Windows propose de l'installer, et le popup affiche **Mise à jour disponible** avec le bouton **Mettre à jour**. Le bouton **Vérifier les mises à jour** force la vérification sans attendre.
2. Au premier clic, Brave demande de choisir le dossier **TwitchClean** (celui qui contient `manifest.json`). Une seule fois : le dossier est mémorisé ensuite.
3. L'extension télécharge la dernière version, remplace ses fichiers et se recharge toute seule, ainsi que les onglets Twitch ouverts.

> L'extension vérifie GitHub à l'ouverture du popup, au démarrage de Brave, à l'ouverture de Twitch et toutes les 6 heures. Si tu es sur une version antérieure à la 1.2.17, fais une dernière mise à jour manuelle (ZIP ou script) pour récupérer ce bouton.

## Options (popup de l'extension)

- **Activer le bloqueur** : blocage réseau et masquage.
- **Contournement SSAI** : remplace la session publicitaire par une session propre (recommandé).
- **Écran noir sur les pubs restantes** : si aucune source propre n'existe, les segments pub sont remplacés par un écran noir muet au lieu de la pub.
- **Sauter les pubs mid-roll** (expérimental, désactivé par défaut) : retire le bloc pub d'une playlist quand le direct suit, pour reprendre la lecture sans écran noir.
- **Diagnostic** : logs et bouton Copier pour signaler un problème.

Si la lecture devient instable, désactive « Contournement SSAI », « Écran noir » et « Sauter les pubs mid-roll » : le blocage réseau et les Boucliers Brave restent actifs.

## Signaler un problème

Ouvre le popup → **Diagnostic** → **Copier**, puis colle les logs dans une [issue](https://github.com/redd1213/twitch-clean/issues) en précisant la chaîne et l'heure.
