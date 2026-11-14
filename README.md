# Battle Vote

Vote du public en temps réel pour battles de danse : le public vote depuis son téléphone, l'écran géant affiche le décompte en direct, la régie pilote le tout.

## Démarrer

```bash
npm install
```

```bash
ADMIN_PASSWORD=MonMotDePasse node server.js
```

| Page | Adresse | Pour qui |
|---|---|---|
| Vote | `/` | Le public (via le QR code) |
| Écran géant | `/ecran` | Le vidéoprojecteur / mur LED (touche F11 pour le plein écran) |
| Régie | `/admin` | L'organisateur (mot de passe) |

## Déroulé d'un battle

1. **Régie** : ajouter le battle (phase, danseur rouge, danseur bleu), puis « Afficher à l'écran ».
2. Les danseurs passent. Choisir la durée, puis **Ouvrir le vote** : les téléphones se débloquent, le chrono tourne.
3. Le vote se ferme seul à la fin du chrono (ou bouton **Fermer**).
4. **Révéler le vainqueur** : le résultat apparaît sur l'écran et sur les téléphones.
5. En cas d'égalité : **Revote** remet les compteurs à zéro.

Par défaut les scores restent cachés au public jusqu'à la révélation (la régie, elle, les voit toujours). Cochez « Afficher les scores en direct » pour montrer la barre qui bouge pendant le vote.

## Anti-fraude

- **Par défaut** : un vote par téléphone et par battle (cookie). Simple, mais un tricheur motivé peut revoter en navigation privée.
- **Mode billets** (recommandé s'il y a un enjeu) : dans la régie, générez autant de codes que de billets, puis cliquez sur « Imprimer les billets QR » : l'appli produit des planches prêtes à imprimer et à découper, avec un QR personnel par billet (un CSV reste disponible pour un imprimeur). Cochez « Exiger un code de billet ». Un code = un téléphone = un vote par battle.

Le bouton « Affiche QR à imprimer » produit le QR général de la page de vote en grand format.

> Les QR pointent vers l'adresse depuis laquelle vous ouvrez la régie (ou `PUBLIC_URL`). Imprimez-les donc une fois l'appli en ligne à son adresse définitive, pas depuis `localhost`.

## Variables

| Variable | Rôle | Défaut |
|---|---|---|
| `ADMIN_PASSWORD` | Mot de passe de la régie | `admin` (à changer !) |
| `PORT` | Port d'écoute | `3000` |
| `PUBLIC_URL` | Adresse publique utilisée dans le QR code, ex. `https://vote.monevent.bj` | déduite de la requête |
| `DATA_FILE` | Fichier de sauvegarde | `data/state.json` |

Les votes sont sauvegardés en continu dans `data/state.json` : si le serveur redémarre, rien n'est perdu. Supprimez ce fichier pour repartir de zéro.

## Mise en ligne

- **Sur Internet** (le public vote avec ses données mobiles) : n'importe quel hébergeur Node.js (VPS, Render, Railway, Fly.io…) avec **une seule instance** et un disque persistant pour `data/`. Mettez l'application derrière HTTPS et renseignez `PUBLIC_URL`.
- **Sans Internet** (Wi-Fi local de la salle) : lancez le serveur sur un ordinateur portable relié au routeur Wi-Fi ; l'adresse à utiliser s'affiche au démarrage (`http://192.168.x.x:3000`). Le public doit se connecter à ce Wi-Fi.

Les pages sont très légères (aucune image, aucune ressource externe) pour fonctionner sur un réseau mobile chargé.
