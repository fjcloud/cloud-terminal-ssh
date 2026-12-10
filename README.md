# Terminal SSH sur GitHub Pages

Le navigateur exécute le client SSH de [SSH Term](https://github.com/c2FmZQ/sshterm), compilé en WebAssembly, et utilise xterm.js pour afficher le terminal. GitHub Pages sert les fichiers. Le Worker Cloudflare ouvre une connexion TCP directe vers le port 22 du bastion et transporte la session chiffrée sur WebSocket. Le client exige la clé publique Ed25519 configurée pour le bastion.

Le Worker prend sa destination dans `SSH_HOST` et exige un sous-domaine de `opentlc.com`. Le navigateur ne fournit aucune destination ni requête DNS au Worker. Le Worker réserve CORS et les ouvertures WebSocket à `SITE_ORIGIN`, avec un code d’accès également requis pour chaque WebSocket. `SITE_ORIGIN` représente l’origine de la page, par exemple `https://fjcloud.github.io`. Les différents chemins sur une même origine GitHub Pages partagent cette origine.

## Essai local

Utiliser Node.js 24 ou ultérieur et Go avec le téléchargement automatique du compilateur Go 1.27.5. Le build récupère une révision épinglée de SSH Term, vérifie son SHA-256 et applique l’intégration du relais et de la clé d’hôte.

Créer `.dev.vars` avec `SSH_HOST`, `SITE_ORIGIN=http://127.0.0.1:4173` et `RELAY_TOKEN` (généré par `openssl rand -hex 24`). Créer `.env.local` avec `VITE_RELAY_URL=ws://127.0.0.1:8787/ssh` et `VITE_SSH_HOST_KEY`, la clé publique vérifiée du bastion au format `ssh-ed25519 AAAA…`. Les deux fichiers sont ignorés par Git.

```sh
npm ci
npm run build
```

Lancer `npm run dev:relay` et `npm run preview` dans deux terminaux. Ouvrir `http://127.0.0.1:4173` et saisir le code du relais. SSH Term demande le mot de passe dans le terminal.

## Déploiement

Déployer le Worker avec `npx wrangler deploy --var SSH_HOST:bastion.exemple.opentlc.com --var SITE_ORIGIN:https://compte.github.io`, en remplaçant les paramètres par les valeurs du compte. Enregistrer `RELAY_TOKEN` comme secret du Worker avec `npx wrangler secret put RELAY_TOKEN`.

Configurer les variables Actions `VITE_RELAY_URL` avec l’URL `wss://` du Worker suivie de `/ssh` et `VITE_SSH_HOST_KEY` avec la clé publique de l’hôte. Choisir GitHub Actions comme source de publication dans les réglages Pages. Le workflow publie `dist/` depuis `main`. Le navigateur télécharge tous les fichiers du client depuis Pages.
