# ADR 003 · Lier le dossier généré à son aperçu

Statut proposé sur la branche de travail. Le cœur reste hors ligne.
L’aperçu appelle le port de répartition existant et conserve le plan.
Les estimations incluent une marge pour les en-têtes Markdown. L’écriture
vérifie de nouveau la taille du texte produit. Un fichier trop grand est
annoncé comme tel et doit être découpé ou faire l’objet d’un autre budget.

Le cœur compare une empreinte de la demande et des textes inclus avec la
copie effectivement transmise au port. Un contenu modifié exige une nouvelle
prévisualisation. Cette empreinte n’est ni une approbation ni une signature.
Les dossiers de décisions et les contrôles externes restent indépendants.

Exemples de régression à bloquer : import de vscode dans le cœur, contenu
remplacé par une chaîne vide, dossier incohérent après une modification.
