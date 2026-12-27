# ADR-005 · Reprise vérifiée pour les assistants

Le bilan d’une étape est une déclaration humaine. Un assistant doit pouvoir vérifier sur disque la révision, les règles approuvées et les décisions au moment où il reprend le travail.

La commande guard exécute DevDoctor à chaque invocation. Le profil JSON et le binaire sont sélectionnés séparément et conservés hors du dépôt analysé. Un profil propose une base Git, le chemin relatif et l’empreinte des règles et les empreintes d’au moins une décision. Son approbation reste humaine. Aucune commande ne peut être fournie par les notes ou par le profil.

Core vérifie les résultats et produit le verdict. Scanner adapte Git, le système de fichiers et le processus DevDoctor. CLI et VS Code déclenchent le même cas d’utilisation. Les contrôles comparent les empreintes avant et après l’analyse. Le rapport est borné et distingue les notes non vérifiées des constats. Aucun résultat mémorisé ne dispense d’une nouvelle analyse. Les erreurs et les écarts hérités bloquent la reprise automatique.

Cette mesure repose sur un poste et des exécutables de confiance. Le contrôle ne signe pas les fichiers, ne fige pas le disque, ne démontre pas la correction métier et ne teste pas les formats ignorés. Les tests applicatifs et la revue des dérogations restent nécessaires.
