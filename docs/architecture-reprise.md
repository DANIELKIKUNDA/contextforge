# Reprendre ContextForge avec un autre assistant

Cette commande contrôle le projet ContextForge lui-même, en local. Aucun modèle
d’IA, serveur ou abonnement requis. Elle ne modifie ni le code analysé ni
les règles. Garder la copie de référence, les décisions, le vérificateur et
les approbations indépendants des modifications de l’agent.

Dans le dépôt avec historique Git complet et la distribution de DevDoctor
extraite hors du dépôt, utiliser Python 3.10+, Node et Git. Avec Windows et
PowerShell, adapter seulement les emplacements.

```powershell
python scripts/architecture.py --devdoctor C:\Outils\DevDoctor\devdoctor.exe --output "$HOME\reprise-01.md"
```

La commande pnpm validate:architecture accepte aussi DEVDOCTOR_BIN.
Pour comparer avec une référence approuvée distincte, fournir ensemble
--base, --policy et --sha256, depuis un canal indépendant.
La référence de démonstration est la phase 11 et la politique initiale est
versionnée sur cette branche. Elle n’assure pas une validation indépendante
si l’agent peut modifier le workflow. La CI doit être relue et protégée.

- 0 indique que le périmètre des sources configuré n’a pas de nouvelle violation.
- 10 indique un nouvel écart ou un échec du scénario demandé.
- 14 indique un contrôle incomplet ou une décision manquante.

Relire la fiche et ses limites. L’empreinte d’une décision identifie le texte
observé, sans valider son sens ni son approbation. Les dépendances locales sont
suivies pour les imports résolus. Des imports de paquets sont interdits par
préfixe. Tout ce qui n’est pas classé reste à examiner. Lancer sur un arbre
stable. Ne pas présenter un rapport d’architecture comme une certification.

Après pnpm install --frozen-lockfile puis pnpm build sur une copie de confiance,
ajouter --contract pour lancer les scénarios du cœur et de la CLI compilée.
Pour transmettre le dossier, relire ses exclusions et joindre la fiche de
reprise au contexte généré. Corriger les écarts, puis produire une nouvelle
fiche dans un nouveau fichier. Cette première version ne synchronise pas les
conversations ni les décisions en arrière-plan.

La vérification couvre aussi les scripts, les configurations de tests et les
exemples. La compilation produit des copies dans apps/*/dist et packages/*/dist.
Le périmètre exclut explicitement ces copies, le contenu téléchargé par les tests
de VS Code dans apps/*/.vscode-test et les sorties locales .contextforge/output.
Les trois textes de décision sont comparés à leurs empreintes de travail. Un
écart demande une revue et interdit de présenter la reprise comme conforme.
Les empreintes ne prouvent pas une approbation humaine. Les archives sans
historique Git ne suffisent pas pour comparer les versions.
