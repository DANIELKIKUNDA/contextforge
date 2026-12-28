# ADR-007 · Dette approuvée et réserves ouvertes

## Contexte

Un projet ancien possède déjà des écarts d'architecture. Les refuser tous empêche d'utiliser le contrôle. Les ignorer tous le rend inutile. Par ailleurs, une réserve notée à une étape disparaissait de la reprise dès l'étape suivante.

## Décision

Le profil de confiance accepte un champ facultatif `dette` : une clé « CODE fichier » et un nombre maximal. Sans ce champ, tout écart hérité bloque, comme avant. Un écart nouveau bloque toujours. Un fichier qui dépasse son plafond bloque en entier. Le profil fait partie du contrat signé par le responsable.

Une réserve reste affichée à chaque reprise tant qu'une étape suivante n'écrit pas « Réserve N levée ».

La seconde analyse DevDoctor d'une même mission est remplacée par la comparaison de l'empreinte des sources, des règles, de l'outil et de la révision. Une modification pendant les tests est toujours refusée.

## Limites

La levée d'une réserve est une note déclarée, pas une preuve. Le programme compte les écarts, il ne juge pas s'ils sont acceptables.
