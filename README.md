# supernintendoclubrecrutement
Site de recrutement du serveur Discord **SUPER NINTENDO CLUB (FR)** — Animateur, Helper, Modérateur.

Node.js (≥ 22.5) • **aucune dépendance npm** (rien à installer) • base SQLite persistante dans `data/recrutement.db`.

## 1. Créer l'application Discord (OAuth2)
1. https://discord.com/developers/applications → **New Application**.
2. Onglet **OAuth2** : copie le **Client ID**, puis **Reset Secret** pour obtenir le **Client Secret**.
3. Dans **Redirects**, ajoute exactement : `http://localhost:3000/auth/callback` (en production : `https://TON-DOMAINE/auth/callback`).
4. Seul le scope `identify` est utilisé (pseudo, identifiant, avatar).

## 2. Configurer
```bash
cp .env.example .env
```
Remplis `.env` :
- `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` (jamais publiés, jamais dans le frontend)
- `BASE_URL` (ex. `http://localhost:3000`, ou ton domaine en `https://`)
- `ADMIN_DISCORD_IDS` : **ton identifiant Discord** (Paramètres Discord > Avancé > Mode développeur, puis clic droit sur ton profil > Copier l'identifiant). Plusieurs ids possibles, séparés par des virgules.
- `TRUST_PROXY=1` si le site est derrière nginx/Caddy/Cloudflare.

## 3. Lancer
```bash
node server.js     # ou : npm start
```
Ouvre http://localhost:3000. Pour un vrai hébergement : un VPS avec Node 22+, un proxy HTTPS (Caddy/nginx), `BASE_URL` en `https://`, et un gestionnaire de processus (pm2 / systemd). Sauvegarde régulièrement le dossier `data/`.

## Fonctionnement et sécurité
- **Administration** : le menu « ADMINISTRATION » n'est ajouté que si `/api/me` (serveur) confirme que ton identifiant figure dans `ADMIN_DISCORD_IDS`. `/administration`, ses fichiers et toutes les routes `/api/admin/*` renvoient **404** à tout autre visiteur. Compteur d'attente dans le menu.
- Sessions en base (cookie `HttpOnly`, `SameSite=Lax`, `Secure` en https, jeton stocké haché), jeton CSRF + contrôle d'origine sur toutes les écritures, état OAuth2 anti-falsification.
- Le jeton d'accès Discord n'est jamais stocké (révoqué aussitôt). Aucun mot de passe.
- Validation côté serveur des 3 questionnaires (`questions.js`), une seule candidature en attente par personne (contrainte en base), anti double envoi (clé unique), limitation de débit, champ piège anti-robots, en-têtes CSP.
- Un candidat n'a accès à aucune candidature (seul l'admin peut lire la liste/détail).
- Images : `public/img/background.jpg` (fond, flouté uniquement à l'affichage) et `public/img/logo.jpg` (logo en haut à gauche), fichiers originaux non modifiés.

## Mettre le bot en ligne
1. Portail développeur > ton application > **Bot** > **Réinitialiser le jeton**, copie-le.
2. Dans `.env`, ajoute : `DISCORD_BOT_TOKEN=le_jeton` (sans espace ni guillemets).
3. Relance `node server.js` : tu dois voir `✔ Bot en ligne : NomDuBot`, et le bot passe en ligne dans Discord.
Le bot reste en ligne tant que le site tourne (en production, via pm2 : `pm2 restart snc-recrutement`).
