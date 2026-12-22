import React from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Globe2, ShieldCheck } from 'lucide-react';

interface TailscaleTabProps {
  onNotify: (message: string) => void;
}

const STEPS = [
  {
    title: 'Installer et connecter Tailscale',
    description:
      'Installez Tailscale sur le PC qui héberge Pivot et sur vos appareils, puis connectez-les au même tailnet.',
  },
  {
    title: 'Autoriser Funnel',
    description:
      'Dans la console d’administration Tailscale, activez Funnel pour votre tailnet. Cette autorisation est nécessaire avant le premier partage.',
  },
  {
    title: 'Lancer le partage sécurisé',
    description:
      'Dans le dossier du projet Pivot, lancez la commande ci-dessous. Elle compile Pivot, génère un mot de passe si nécessaire et démarre Funnel.',
  },
  {
    title: 'Se connecter puis arrêter',
    description:
      'Ouvrez l’adresse HTTPS affichée dans le terminal, puis entrez l’utilisateur « pivot » et le mot de passe affiché. Faites Ctrl+C dans le terminal pour couper le partage.',
  },
];

export function TailscaleTab({ onNotify }: TailscaleTabProps) {
  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText('npm run funnel');
      onNotify('Commande copiée.');
    } catch {
      onNotify('Copie indisponible : copiez la commande affichée manuellement.');
    }
  };

  return (
    <section className="w-full space-y-5 pt-1">
      <header className="rounded-2xl bg-gradient-to-br from-sky-700 to-indigo-800 p-5 sm:p-7 text-white shadow-sm">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <Globe2 className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sky-100">
              Connexion à distance
            </p>
            <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold">
              Tailscale Funnel
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-sky-50">
              Préparez un accès HTTPS temporaire à Pivot, même lorsque vos appareils ne sont
              pas sur le même Wi-Fi.
            </p>
          </div>
        </div>
      </header>

      <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
        <p className="text-sm leading-5">
          <strong>Funnel rend Pivot accessible depuis Internet.</strong> L’accès est protégé
          par mot de passe. Ne partagez pas ce mot de passe; arrêtez le partage avec Ctrl+C
          lorsque vous avez terminé. Cela partage l’interface web, pas les fichiers locaux du
          PC.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((step, index) => (
          <article
            key={step.title}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-100 text-xs font-bold text-sky-800">
                {index + 1}
              </span>
              <h2 className="font-display text-sm font-bold text-slate-900">{step.title}</h2>
            </div>
            <p className="mt-3 text-sm leading-5 text-slate-600">{step.description}</p>
            {index === 2 && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-slate-950 px-3 py-2.5 text-white">
                <code className="text-sm">npm run funnel</code>
                <button
                  type="button"
                  onClick={() => void copyCommand()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white/10 px-2.5 text-xs font-semibold hover:bg-white/20"
                  aria-label="Copier la commande npm run funnel"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copier
                </button>
              </div>
            )}
          </article>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <a
          href="https://login.tailscale.com/admin"
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white hover:bg-sky-800"
        >
          <ExternalLink className="h-4 w-4" />
          Console Tailscale
        </a>
        <a
          href="/tailscale-funnel-guide.txt"
          download
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ShieldCheck className="h-4 w-4" />
          Télécharger le guide
        </a>
      </div>

      <p className="flex items-center gap-2 text-xs text-slate-500">
        <Check className="h-4 w-4 text-emerald-600" />
        Funnel ne démarre pas automatiquement; la commande doit rester ouverte pendant le partage.
      </p>
    </section>
  );
}
