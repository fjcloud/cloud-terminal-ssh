# Cloud Terminal SSH

Le navigateur utilise [SSH Term](https://github.com/c2FmZQ/sshterm), compilé en WebAssembly, pour ouvrir un shell sur le bastion du labo. GitHub Pages sert le terminal. Le relais Cloudflare SSH transporte la session chiffrée jusqu’au port 22 et le client exige la clé publique Ed25519 configurée pour ce bastion.

## Ouvrir un atelier

Choisir le guide, puis saisir l’identifiant ou le lien de l’atelier, l’e-mail du siège et le mot de passe de l’atelier. Le formulaire demande ensuite le code du relais dans une boîte de dialogue. Le Worker catalogue contacte l’API Red Hat Demo Platform et accepte uniquement une attribution correspondant au bastion configuré. Les guides ROSA et ARO de Cloud Terminal peuvent s’afficher à côté du shell. Le bouton de partage inclut uniquement l’identifiant de l’atelier et le guide choisi. L’accès SSH manuel est disponible avec `?mode=ssh`. Le lien d’ouverture du terminal dans un nouvel onglet permet de démarrer une session indépendante.

Le client utilise les identifiants SSH attribués. AWS et OpenShift sont configurés dans le shell de cette session via les variables exportées, sans écrire de fichiers de configuration sur le bastion. Le terminal affiche une confirmation une fois les variables chargées. Le proxy catalogue renvoie uniquement les champs utilisés par cette fonction et désactive la mise en cache des réponses.

SSH Term envoie un signal de maintien de connexion toutes les 15 secondes et laisse jusqu’à 90 secondes au bastion pour répondre. Le signal passe dans SSH sans produire de saisie dans le shell.

## Essai local

Utiliser Node.js 24 ou ultérieur et Go avec le téléchargement automatique du compilateur Go 1.27.5. Le build vérifie le SHA-256 de la révision épinglée de SSH Term avant de la compiler.

Créer `.dev.vars` avec `SSH_HOST`, `SITE_ORIGIN=http://127.0.0.1:4173` et `RELAY_TOKEN` (généré par `openssl rand -hex 24`). Créer `.env.local` avec `VITE_RELAY_URL=ws://127.0.0.1:8787/ssh`, `VITE_CATALOG_URL=http://127.0.0.1:8788` et `VITE_SSH_HOST_KEY`, la clé publique vérifiée du bastion au format `ssh-ed25519 AAAA…`. Les deux fichiers sont ignorés par Git.

```sh
npm ci
npm run build
```

Lancer `npm run dev:relay`, `npm run dev:catalog` et `npm run preview` dans trois terminaux. Ouvrir `http://127.0.0.1:4173`.

## Déploiement

Déployer le relais SSH via `wrangler.jsonc` et le proxy catalogue via `wrangler.catalog.jsonc`. Configurer `SSH_HOST` avec le même bastion sous `opentlc.com` et `SITE_ORIGIN` avec l’origine GitHub Pages sur les deux Workers. Enregistrer le même `RELAY_TOKEN` comme secret de chacun. Le contrôle d’origine se fait au niveau `https://compte.github.io` et les chemins GitHub Pages du même compte partagent cette origine.

Dans GitHub Actions, définir `VITE_RELAY_URL` avec l’URL `wss://` du relais suivie de `/ssh`, `VITE_CATALOG_URL` avec l’origine `https://` du Worker catalogue, et `VITE_SSH_HOST_KEY` avec la clé publique du bastion. Le workflow publie `dist/` depuis `main`.
