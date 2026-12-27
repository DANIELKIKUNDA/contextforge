# ADR-004 · Mémoire de projet locale

La reprise doit survivre au changement de session et permettre de repérer un écart avant de transmettre un bilan à un autre intervenant.

Core valide les notes, distingue les déclarations des observations et compare les empreintes. Le port MemoryPort sépare ces décisions du stockage. NodeMemory réalise les entrées et sorties dans Scanner. L’extension et la commande indépendante passent par les mêmes fonctions et le même détecteur de secrets.

Le journal versionné contient les étapes et le dernier inventaire. Une écriture explicite remplace le fichier sous verrou. Le chemin réel du projet lie le journal à un dossier. Le contrôle SHA-256 détecte une corruption accidentelle, sans garantir l’identité de l’auteur. Aucune note ne vaut approbation des règles DevDoctor.

Les notes restent en clair. Le répertoire .contextforge doit être exclu des partages. Aucun ajout automatique aux packs, aucun appel réseau, aucune exécution de texte saisi. L’utilisateur vérifie les références et choisit ce qu’il transmet. L’inventaire est limité aux formats gérés et aux fichiers sauvegardés sur disque. Il ne constitue pas une transaction sur le système de fichiers.
