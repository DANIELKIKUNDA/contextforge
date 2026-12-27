import type { ContextPackManifest } from '@contextforge/contracts';

/**
 * Génère le contenu du fichier README.md du pack.
 * Le README est déterministe : mêmes entrées → même sortie.
 */
export class ReadmeGenerator {
  /** Génère le contenu Markdown du README. */
  generate(manifest: ContextPackManifest): string {
    const lines: string[] = [];

    lines.push(`# ${manifest.name}`);
    lines.push('');
    lines.push(`**Objective** : ${manifest.objective}`);
    lines.push(`**Profile** : ${manifest.profile}`);
    lines.push(`**Generated** : ${manifest.generatedAt}`);
    lines.push('');
    if (manifest.snapshotSha256) {
      lines.push(
        '## Reprise du projet',
        '',
        `Empreinte du contexte : ${manifest.snapshotSha256}`,
        '',
      );
      const decisions = manifest.includedFiles.filter((path) =>
        /(^|\/)(AGENTS\.md|CLAUDE\.md|docs\/(adr|decisions)\/.+\.md)$/i.test(path),
      );
      if (!decisions.length) lines.push('Aucune décision détectée dans cette sélection.');
      for (const path of decisions) lines.push(`- À relire : ${path}`);
      lines.push('', 'Vérifier les exclusions et les contrôles requis avant de commencer.', '');
    }
    lines.push('## 📦 Volumes');
    lines.push('');

    for (const [index, volume] of manifest.volumes.entries()) {
      lines.push(
        `- **Volume ${index + 1}** : \`${volume.outputFileName}\` (${volume.fileCount} fichiers, ~${volume.estimatedTokens} tokens)`,
      );
    }

    lines.push('');
    lines.push('## 📊 Résumé');
    lines.push('');
    lines.push('| Catégorie | Compte |');
    lines.push('|---|---|');
    lines.push(`| Fichiers inclus | ${manifest.includedFiles.length} |`);
    lines.push(`| Fichiers exclus | ${manifest.excludedFiles.length} |`);
    lines.push(`| Fichiers bloqués | ${manifest.blockedFiles.length} |`);
    lines.push(`| Fichiers surdimensionnés | ${manifest.oversizedFiles.length} |`);
    lines.push(`| Fichiers en échec | ${manifest.failedFiles.length} |`);
    lines.push('');
    lines.push('## 🔒 Sécurité');
    lines.push('');
    lines.push(`- Findings : ${manifest.securitySummary.totalFindings}`);
    lines.push(`- Sévérité maximale : ${manifest.securitySummary.highestSeverity}`);
    lines.push(`- Fichiers bloqués : ${manifest.securitySummary.blockedFileCount}`);
    lines.push('');

    if (manifest.warnings.length > 0) {
      lines.push('## ⚠️ Avertissements');
      lines.push('');
      for (const w of manifest.warnings) {
        lines.push(`- ${w}`);
      }
      lines.push('');
    }

    lines.push('---');
    lines.push('*Généré par ContextForge*');

    return `${lines.join('\n')}\n`;
  }
}
