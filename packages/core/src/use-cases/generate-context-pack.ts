import type {
  ContextPackManifest,
  ContextPackPreview,
  ContextPackResult,
  GenerateContextPackInput,
  IncludedFileDecision,
  PackVolume,
} from '@contextforge/contracts';
import { GenerationError } from '../errors/core-errors.js';
import type { CancellationPort } from '../ports/cancellation.port.js';
import type { ClockPort } from '../ports/clock.port.js';
import type { ContextPackWriterPort } from '../ports/context-pack-writer.port.js';
import type { FileContentReaderPort } from '../ports/file-content-reader.port.js';
import type { IdGeneratorPort } from '../ports/id-generator.port.js';
import type { LastPackRegistryPort } from '../ports/last-pack-registry.port.js';
import type { ProgressReporterPort } from '../ports/progress-reporter.port.js';
import { RequestFingerprintService } from '../services/request-fingerprint-service.js';

/**
 * Contexte mutable interne utilisé pendant la génération.
 */
interface GenerationContext {
  input: GenerateContextPackInput;
  preview: ContextPackPreview;
  startedAtMs: number;
  packId: string;
  volumes: PackVolume[];
  manifest: ContextPackManifest;
  contents: Map<string, string>;
  outputRoot: string;
  outputDirectory: string;
  temporaryDir: string;
  warnings: string[];
}

/**
 * Cas d'usage principal de génération d'un Context Pack (Phase 8).
 * Orchestre l'écriture atomique de tous les fichiers de sortie,
 * la validation, le commit et l'enregistrement du dernier pack.
 *
 * Toutes les dépendances sont injectées via le constructeur.
 */
export class GenerateContextPack {
  constructor(
    private readonly contextPackWriter: ContextPackWriterPort,
    private readonly fileContentReader: FileContentReaderPort,
    private readonly progressReporter: ProgressReporterPort,
    private readonly cancellation: CancellationPort,
    private readonly clock: ClockPort,
    private readonly idGenerator: IdGeneratorPort,
    private readonly lastPackRegistry: LastPackRegistryPort,
  ) {}

  /**
   * Point d'entrée unique.
   * Exécute le pipeline complet de génération en 9 étapes.
   */
  async execute(
    input: GenerateContextPackInput,
    preview: ContextPackPreview,
  ): Promise<ContextPackResult> {
    const ctx = this.makeContext(input, preview);

    // Étape 1 : validation des entrées
    this.report(ctx, 1, 'validation des entrées');
    this.checkCancelled();
    this.validateInput(ctx);

    // Étape 2 : construction du manifest
    this.report(ctx, 2, 'construction du manifest');
    this.checkCancelled();
    this.buildManifest(ctx);

    // Étape 3 : construction des volumes
    this.report(ctx, 3, 'construction des volumes');
    this.checkCancelled();
    this.buildVolumes(ctx);

    // Étape 4 : écriture temporaire
    this.report(ctx, 4, 'écriture temporaire');
    this.checkCancelled();
    await this.writeTemporary(ctx);

    try {
      this.report(ctx, 5, 'validation des sorties');
      this.checkCancelled();
      await this.validateOutputs(ctx);
      this.report(ctx, 6, 'commit atomique');
      this.checkCancelled();
    } catch (error) {
      if (ctx.temporaryDir) {
        await this.contextPackWriter.rollback(ctx.temporaryDir).catch(() => {});
      }
      throw error;
    }
    await this.commit(ctx);

    // Étape 7 : enregistrement du dernier pack
    this.report(ctx, 7, 'enregistrement du dernier pack');
    this.lastPackRegistry.set(ctx.input.projectRoot, ctx.outputDirectory);

    // Étape 8 : construction du résultat
    this.report(ctx, 8, 'construction du résultat');
    return this.buildResult(ctx);
  }

  // ── helpers ───────────────────────────────────────

  private makeContext(
    input: GenerateContextPackInput,
    preview: ContextPackPreview,
  ): GenerationContext {
    return {
      input,
      preview,
      startedAtMs: this.clock.now().getTime(),
      packId: this.idGenerator.generatePackId(),
      volumes: [],
      manifest: this.createEmptyManifest(input, preview),
      contents: new Map(),
      outputRoot: '',
      outputDirectory: '',
      temporaryDir: '',
      warnings: [],
    };
  }

  private createEmptyManifest(
    input: GenerateContextPackInput,
    _preview: ContextPackPreview,
  ): ContextPackManifest {
    const projectName = this.projectNameFromRoot(input.projectRoot);

    return {
      schemaVersion: '1.0.0',
      snapshotSha256: input.requestFingerprint,
      contextForgeVersion: '1.0.0-rc.2',
      packId: '',
      name: `ContextPack-${projectName}`,
      objective: input.objective,
      profile: input.profile,
      projectName,
      generatedAt: new Date().toISOString(),
      estimationStrategy: 'character-token-estimator',
      limits: {
        tokenLimit: input.tokenLimit,
        maxFileSizeBytes: 1_048_576,
      },
      includedFiles: [],
      excludedFiles: [],
      blockedFiles: [],
      oversizedFiles: [],
      failedFiles: [],
      volumes: [],
      warnings: [],
      securitySummary: {
        totalFindings: 0,
        highestSeverity: 'none',
        blockedFileCount: 0,
      },
      outputFiles: [],
    };
  }

  private report(_ctx: GenerationContext, step: number, message: string): void {
    this.progressReporter.report({
      phase: 'generating',
      percent: Math.round((step / 8) * 100),
      message,
      processed: step,
      total: 8,
    });
  }

  private checkCancelled(): void {
    this.cancellation.throwIfCancelled();
  }

  // ── étapes ────────────────────────────────────────

  private validateInput(ctx: GenerationContext): void {
    if (
      ctx.input.previewId !== ctx.preview.previewId ||
      ctx.input.requestFingerprint !== ctx.preview.requestFingerprint
    ) {
      throw new GenerationError('Aperçu incompatible avec cette demande');
    }
    if (!ctx.input.previewId) {
      throw new GenerationError('previewId requis pour la génération', {
        metadata: { packId: ctx.packId, phase: 'validation' },
      });
    }
    if (!ctx.input.requestFingerprint) {
      throw new GenerationError('requestFingerprint requis pour la génération', {
        metadata: { packId: ctx.packId, phase: 'validation' },
      });
    }
    if (!ctx.input.projectRoot) {
      throw new GenerationError('projectRoot requis pour la génération', {
        metadata: { packId: ctx.packId, phase: 'validation' },
      });
    }
  }

  private buildManifest(ctx: GenerationContext): void {
    const preview = ctx.preview;
    const includedDecisions = preview.decisions.filter(
      (d): d is IncludedFileDecision => d.status === 'included',
    );

    // Extraction sûre des chemins relatifs quel que soit le type de décision
    const extractPath = (d: (typeof preview.decisions)[number]): string => {
      if ('relativePath' in d && typeof d.relativePath === 'string') {
        return d.relativePath;
      }
      if ('file' in d && d.file && typeof d.file.relativePath === 'string') {
        return d.file.relativePath;
      }
      return '';
    };

    ctx.manifest = {
      ...ctx.manifest,
      packId: ctx.packId,
      includedFiles: includedDecisions.map((d) => d.file.relativePath as string),
      excludedFiles: preview.decisions
        .filter((d) => d.status === 'excluded')
        .map(extractPath)
        .filter(Boolean),
      blockedFiles: preview.decisions
        .filter((d) => d.status === 'blocked')
        .map((d) => d.file.relativePath as string),
      oversizedFiles: preview.decisions
        .filter((d) => d.status === 'oversized')
        .map((d) => d.file.relativePath as string),
      failedFiles: preview.decisions
        .filter((d) => d.status === 'failed')
        .map(extractPath)
        .filter(Boolean),
      securitySummary: {
        totalFindings: preview.decisions.reduce(
          (sum, d) => sum + (d.status === 'blocked' ? d.findings.length : 0),
          0,
        ),
        highestSeverity: preview.decisions.reduce<
          ContextPackManifest['securitySummary']['highestSeverity']
        >((max, d) => {
          if (d.status !== 'blocked') return max;
          const severityOrder: Array<ContextPackManifest['securitySummary']['highestSeverity']> = [
            'critical',
            'high',
            'medium',
            'low',
            'none',
          ];
          const currentIdx = severityOrder.indexOf(d.highestSeverity);
          const maxIdx = severityOrder.indexOf(max);
          return currentIdx < maxIdx ? d.highestSeverity : max;
        }, 'none'),
        blockedFileCount: preview.decisions.filter((d) => d.status === 'blocked').length,
      },
      warnings: [...preview.warnings],
    };
  }

  private buildVolumes(ctx: GenerationContext): void {
    const includedDecisions = ctx.preview.decisions.filter(
      (d): d is IncludedFileDecision => d.status === 'included',
    );

    if (includedDecisions.length === 0) {
      ctx.volumes = [];
      ctx.manifest = {
        ...ctx.manifest,
        volumes: [],
        outputFiles: [
          'README.md',
          'manifest.json',
          'included-files.md',
          'exclusions.md',
          'warnings.md',
        ],
      };
      return;
    }

    ctx.volumes = [...(ctx.preview.plannedVolumes ?? [])];
    const remaining = new Map(includedDecisions.map((d) => [d.file.id, d.estimatedTokens]));
    if (remaining.size !== includedDecisions.length) {
      throw new GenerationError('Identifiants de fichiers en double');
    }
    const manifestVolumes = ctx.volumes.map((v, index) => {
      const name = `context-${String(index + 1).padStart(2, '0')}.md`;
      let total = 0;
      for (const id of v.fileIds) {
        const tokens = remaining.get(id);
        if (tokens === undefined) throw new GenerationError('Volume incohérent');
        remaining.delete(id);
        total += tokens;
      }
      if (
        v.index !== index ||
        v.outputFileName !== name ||
        !v.fileIds.length ||
        v.estimatedTokens !== total ||
        total > ctx.input.tokenLimit
      ) {
        throw new GenerationError('Répartition invalide. Refaire la prévisualisation.');
      }
      const fileCount = v.fileIds.length;
      return {
        index: v.index + 1,
        outputFileName: v.outputFileName,
        fileCount,
        estimatedTokens: v.estimatedTokens,
        estimatedBytes: v.estimatedBytes,
      };
    });
    if (remaining.size) throw new GenerationError('Fichiers absents des volumes');
    ctx.manifest = {
      ...ctx.manifest,
      volumes: manifestVolumes,
      outputFiles: [
        'README.md',
        ...ctx.volumes.map((volume) => volume.outputFileName),
        'manifest.json',
        'included-files.md',
        'exclusions.md',
        'warnings.md',
      ],
    };
  }

  private async writeTemporary(ctx: GenerationContext): Promise<void> {
    const outputDir = ctx.input.outputDirectory ?? '.contextforge/output';
    const projectName = this.projectNameFromRoot(ctx.input.projectRoot);
    const projectRoot = ctx.input.projectRoot.replace(/[\\/]+$/, '');
    const relativeOutputDir = outputDir.replace(/^[\\/]+|[\\/]+$/g, '');

    ctx.outputRoot = `${projectRoot}/${relativeOutputDir}`;
    ctx.outputDirectory = `${ctx.outputRoot}/${projectName}-${ctx.packId}`;

    try {
      const included = ctx.preview.decisions.filter(
        (decision): decision is IncludedFileDecision => decision.status === 'included',
      );

      for (const decision of included) {
        this.checkCancelled();
        const result = await this.fileContentReader.read(decision.file, {
          maxBytes: ctx.manifest.limits.maxFileSizeBytes,
        });
        ctx.contents.set(decision.file.relativePath as string, result.content);
      }

      const digest = new RequestFingerprintService().snapshot(ctx.input, ctx.contents);
      if (digest !== ctx.preview.requestFingerprint || ctx.contents.size !== included.length) {
        throw new GenerationError('Contenu modifié. Refaire la prévisualisation.');
      }
      ctx.temporaryDir = await this.contextPackWriter.writeTemporary({
        packId: ctx.packId,
        outputRoot: ctx.outputRoot,
        volumes: ctx.volumes,
        manifest: ctx.manifest,
        preview: ctx.preview,
        contents: ctx.contents,
      });
    } catch (err) {
      throw new GenerationError(
        `Échec de l'écriture temporaire : ${err instanceof Error ? err.message : String(err)}`,
        { metadata: { packId: ctx.packId, phase: 'write_temporary' } },
      );
    }
  }

  private async validateOutputs(ctx: GenerationContext): Promise<void> {
    const issues = await this.contextPackWriter.validateTemporary(ctx.temporaryDir);
    if (issues.length > 0) {
      throw new GenerationError('Validation temporaire du dossier échouée');
    }

    if (!ctx.temporaryDir) {
      throw new GenerationError('Répertoire temporaire non défini après écriture', {
        metadata: { packId: ctx.packId, phase: 'validate' },
      });
    }
  }

  private async commit(ctx: GenerationContext): Promise<void> {
    try {
      await this.contextPackWriter.commit(ctx.temporaryDir, ctx.outputDirectory);
    } catch (err) {
      // Rollback en cas d'échec du commit
      await this.contextPackWriter.rollback(ctx.temporaryDir).catch(() => {
        // Ignorer les erreurs de rollback, on fait le maximum
      });
      throw new GenerationError(
        `Échec du commit atomique : ${err instanceof Error ? err.message : String(err)}`,
        { metadata: { packId: ctx.packId, phase: 'commit' } },
      );
    }
  }

  private buildResult(ctx: GenerationContext): ContextPackResult {
    const durationMs = Date.now() - ctx.startedAtMs;

    return {
      packId: ctx.packId,
      status: 'generated',
      outputDirectory: ctx.outputDirectory,
      readmePath: `${ctx.outputDirectory}/README.md`,
      manifestPath: `${ctx.outputDirectory}/manifest.json`,
      volumePaths: ctx.volumes.map((v) => `${ctx.outputDirectory}/${v.outputFileName}`),
      includedFilesPath: `${ctx.outputDirectory}/included-files.md`,
      exclusionsPath: `${ctx.outputDirectory}/exclusions.md`,
      warningsPath: `${ctx.outputDirectory}/warnings.md`,
      includedCount: ctx.manifest.includedFiles.length,
      blockedCount: ctx.manifest.blockedFiles.length,
      estimatedTokens: ctx.preview.estimatedTokens,
      generatedAt: new Date().toISOString(),
      durationMs,
      warnings: ctx.warnings,
    };
  }

  private projectNameFromRoot(projectRoot: string): string {
    const normalized = projectRoot.replace(/\\/g, '/').replace(/\/$/, '');
    return normalized.split('/').filter(Boolean).at(-1) ?? 'unknown';
  }
}
