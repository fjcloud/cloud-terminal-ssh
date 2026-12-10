# Terminal SSH Unkernel

L’interface charge Alpine et OpenSSH dans le navigateur avec Unkernel. GitHub Pages sert les fichiers, puis un Worker Cloudflare transporte les octets SSH entre le navigateur et le bastion. Le Worker ouvre directement une connexion TCP sur le port 22, et le WebSocket reste ouvert pendant la session. OpenSSH vérifie la clé d’hôte configurée et chiffre la session de bout en bout.

Le Worker prend sa destination dans `SSH_HOST`. Il accepte un seul hôte situé sous `opentlc.com`, sur le port 22. Le navigateur ne fournit aucune destination ni requête DNS au Worker. Le Worker vérifie aussi l’origine de la page et un code d’accès aléatoire. Le mot de passe SSH se saisit dans OpenSSH, dans le terminal.

## Essai local

Utiliser Node.js 24 ou ultérieur et un navigateur compatible WebAssembly JSPI, par exemple Chrome 137 ou ultérieur. Créer `.dev.vars` avec `SSH_HOST`, `SITE_ORIGIN=http://127.0.0.1:4173` et `RELAY_TOKEN` (généré par `openssl rand -hex 24`). Créer `.env.local` avec `VITE_RELAY_URL=ws://127.0.0.1:8787/ssh` et `VITE_SSH_HOST_KEY`, la clé publique Ed25519 vérifiée du bastion au format `ssh-ed25519 AAAA…`. Les deux fichiers sont ignorés par Git.

```sh
npm ci
npm run build
```

Lancer `npm run dev:relay` et `npm run preview` dans deux terminaux. Ouvrir `http://127.0.0.1:4173` et saisir le code du relais. OpenSSH demande le mot de passe dans le terminal.

## Déploiement

Déployer le Worker avec `npx wrangler deploy --var SSH_HOST:<bastion.opentlc.com> --var SITE_ORIGIN:https://<compte>.github.io`, en remplaçant les paramètres par les valeurs du compte. Enregistrer `RELAY_TOKEN` comme secret du Worker avec `npx wrangler secret put RELAY_TOKEN`.

Configurer les variables Actions `VITE_RELAY_URL` avec l’URL `wss://` du Worker suivie de `/ssh` et `VITE_SSH_HOST_KEY` avec la clé publique de l’hôte. Choisir GitHub Actions comme source de publication dans les réglages Pages. Le workflow publie `dist/` depuis `main`. Les dépendances du client SSH sont préparées pendant le build et servies par Pages avec le reste de l’application.
