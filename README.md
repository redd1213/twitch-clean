# Twitch Clean

Extension **Brave / Chrome / Edge** (non empaquetée) qui bloque les pubs et traqueurs liés à Twitch, coupe le son pendant les écrans publicitaires et contourne les pubs SSAI quand une source propre est disponible.

> Extension locale et gratuite, non publiée sur un store. Aucune donnée n'est envoyée : tout reste dans le navigateur.

## Installation

1. Télécharge la dernière version : [twitch-clean.zip](https://github.com/redd1213/twitch-clean/releases/latest/download/twitch-clean.zip)
2. Décompresse le ZIP dans un dossier fixe (ex. `Documents\TwitchClean`). Ne le supprime pas ensuite.
3. Ouvre `brave://extensions` (ou `chrome://extensions` / `edge://extensions`).
4. Active le **Mode développeur** (en haut à droite).
5. Clique **Charger l'extension non empaquetée** et choisis le dossier décompressé (celui qui contient `manifest.json`).
6. Va sur [twitch.tv](https://www.twitch.tv/) et recharge la page (F5).

## Mise à jour

1. Re-télécharge le ZIP via le **même lien** ci-dessus.
2. Décompresse-le et remplace les fichiers de ton dossier (ou charge le nouveau dossier).
3. Dans `brave://extensions`, clique **Actualiser** sur la carte Twitch Clean, puis F5 sur Twitch.

## Options (popup de l'extension)

- **Activer le bloqueur** : blocage réseau et masquage.
- **Contournement SSAI** : remplace la session publicitaire par une session propre (recommandé).
- **Écran noir sur les pubs restantes** : si aucune source propre n'existe, les segments pub sont remplacés par un écran noir muet au lieu de la pub.
- **Diagnostic** : logs et bouton Copier pour signaler un problème.

Si la lecture devient instable, désactive « Contournement SSAI » et « Écran noir » : le blocage réseau et les Boucliers Brave restent actifs.

## Signaler un problème

Ouvre le popup → **Diagnostic** → **Copier**, puis colle les logs dans une [issue](https://github.com/redd1213/twitch-clean/issues) en précisant la chaîne et l'heure.
