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
| `ADMIN_PASSWORD` | Mot de passe de la régie (obligatoire en production, 10 caractères minimum) | `admin` en local |
| `PUBLIC_URL` | Adresse publique utilisée dans les QR codes, ex. `https://vote.monevent.bj` | déduite de la requête |
| `TRUST_PROXY` | Mettre `1` derrière un hébergeur ou un proxy HTTPS (Render, Railway, Fly.io, Nginx) | désactivé |
| `ORGANISATEUR` | Nom de l'organisateur affiché dans les pages légales | texte générique |
| `CONTACT` | E-mail ou téléphone de contact affiché dans les pages légales | texte générique |
| `PORT` | Port d'écoute | `3000` |
| `DATA_FILE` | Fichier de sauvegarde | `data/state.json` |
| `NODE_ENV` | `production` active la vérification du mot de passe | — |

Les votes sont sauvegardés en continu dans `data/state.json`, et une dernière fois à l'arrêt du serveur : un redémarrage ne fait rien perdre. Supprimez ce fichier pour repartir de zéro.

## Mise en ligne

L'appli doit tourner comme **un seul serveur Node.js permanent** avec un **disque persistant** pour `data/`. Elle ne fonctionne pas sur les plateformes « serverless » (Vercel, Netlify, Cloudflare Pages) : elles ne gardent pas de connexion ouverte avec les téléphones et n'ont pas de disque.

Hébergeurs adaptés : Render, Railway, Fly.io ou un petit VPS. Un `Dockerfile` est fourni :

```bash
docker build -t battle-vote .
```

```bash
docker run -d -p 3000:3000 -v battle-data:/app/data -e ADMIN_PASSWORD=... -e PUBLIC_URL=https://vote.monevent.bj -e TRUST_PROXY=1 battle-vote
```

Réglages à faire chez l'hébergeur : une seule instance, un volume monté sur `/app/data`, HTTPS activé, le contrôle de santé sur `/healthz`, et les variables ci-dessus.

**Sans Internet** (Wi-Fi local de la salle) : lancez le serveur sur un ordinateur portable relié au routeur Wi-Fi ; l'adresse à utiliser s'affiche au démarrage (`http://192.168.x.x:3000`). Le public doit se connecter à ce Wi-Fi.

## Capacité

Mesuré sur la version actuelle : **10 000 téléphones connectés en même temps**, qui votent tous dans la même seconde, sont comptés en 1 à 1,5 seconde sans aucun vote perdu, avec environ 200 Mo de mémoire. Au-delà de 5 000 téléphones, l'écran se rafraîchit 2 fois par seconde au lieu de 5 pour soulager le serveur.

Pour vérifier l'hébergement réel avant l'événement, lancez le test de charge depuis un ordinateur (il crée un battle « TEST DE CHARGE », fait voter des téléphones simulés, puis le supprime) :

```bash
node scripts/test-charge.js https://vote.monevent.bj MotDePasseRegie 2000
```

Commencez par 2 000 ; une connexion Internet domestique limite souvent avant le serveur. Ne le lancez pas pendant l'événement.

## Sécurité

- La régie utilise une session par cookie (24 h) ; 10 essais de mot de passe ratés bloquent l'adresse IP pendant 10 minutes.
- Les identifiants de vote sont signés : impossible d'en fabriquer de faux sans passer par la page de vote.
- Un téléphone qui rate 10 codes de billet est bloqué 10 minutes.
- Le mode billets reste la vraie protection anti-fraude : sans lui, quelqu'un qui efface ses cookies peut revoter.
