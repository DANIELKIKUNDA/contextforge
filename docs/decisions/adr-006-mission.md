# ADR-006 · Surveillance, exigences et passage de relais

Une session de surveillance relance le contrôle à intervalles réguliers sans installer de service et sans lancer les tests du projet. Les appels sont séquentiels. Une tentative d’intégration doit en plus comparer le contenu suivi sur disque à celui de l’index Git.

Le contrat de mission et les tests de confiance sont conservés hors du projet. Le responsable approuve leur empreinte indépendamment du journal. Un lien entre une décision, une source analysée et un essai nommé rend une exigence vérifiable. Les essais sont lancés explicitement et leur sortie brute ne passe pas dans la fiche. Un échec, une absence ou un changement pendant les essais empêche la validation.

Le cœur arbitre les états, la traçabilité et le passage de relais. Les adaptateurs gèrent Git, le processus de test, le temps et les fichiers. Le bilan local reste une déclaration. La réception exige une nouvelle analyse et une nouvelle exécution des tests sur le même poste. Les identifiants de session ne constituent pas une authentification.

Le dépôt, les outils et les tests exécutés doivent être de confiance. Un test Node possède les droits du compte local. Aucune installation de hook, communication externe, modification des sources ou approbation automatique de politique.
