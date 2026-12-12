# Connexion Tailscale et Funnel

L’onglet **Tailscale** dans Pivot présente ces étapes et permet de télécharger le guide
`public/tailscale-funnel-guide.txt`. Le script `npm run funnel` prépare un partage public
temporaire de l’interface web Pivot :

1. Installez Tailscale sur le PC hôte et connectez-le à votre tailnet.
2. Activez Funnel pour ce tailnet depuis la console d’administration Tailscale.
3. Dans le dossier Pivot, lancez `npm run funnel`.
4. Copiez l’URL HTTPS affichée par Tailscale et connectez-vous avec l’utilisateur `pivot` et le mot de passe affiché dans le terminal.
5. Pour arrêter l’accès public, utilisez `Ctrl+C` dans le terminal.

Le PC hôte doit avoir Tailscale connecté, Node.js/npm et les dépendances du projet Pivot.
Le serveur doit être lancé depuis le dossier du projet.

Le script vérifie la connexion Tailscale, construit l’application et démarre le serveur web sur le port `3000` (modifiable avec `PORT`). L’accès HTTP est protégé par authentification Basic et un mot de passe aléatoire de 24 octets, sauf si `PIVOT_REMOTE_ACCESS_PASSWORD` fournit un mot de passe d’au moins 24 caractères.

**Funnel rend l’interface accessible depuis Internet**, et pas seulement aux appareils de votre tailnet. Ne partagez l’URL ni le mot de passe publiquement. Le processus reste au premier plan et Funnel n’est pas activé au démarrage de Pivot. La connexion n’expose pas le pont local de fichiers du bureau; elle donne accès à la version web, protégée par le mot de passe.
