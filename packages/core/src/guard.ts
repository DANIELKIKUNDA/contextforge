import { createHash } from 'node:crypto';
import type { MemoryPort } from './project-memory.js';
import { resumeMemory } from './project-memory.js';

type Policy = {
  version: 1;
  base: string;
  policy: string;
  sha256: string;
  decisions: Record<string, string>;
  // Écarts déjà présents dans la base, acceptés un par un : « CODE fichier » et plafond.
  dette?: Record<string, number>;
};
type Finding = { code: string; file: string; line?: number };
type Inventory = {
  checked_files: number;
  checked_paths: string[];
  scope_status: string;
  unclassified_files: number;
  unsupported_files: number;
  limited_files: number;
  rejected_files: number;
  unclassified_paths?: unknown;
  unsupported_paths?: unknown;
  limited_paths?: unknown;
  rejected_paths?: unknown;
};
type Result = {
  schema_version: number;
  command: string;
  exit_code: number;
  status: string;
  coverage_status: string;
  result: {
    base_commit: string;
    head_commit: string;
    policy_sha256: string;
    current_tree: string;
    current: { inventory: Inventory; violations: number; waived: number };
    existing: Finding[];
    new: Finding[];
    resolved: Finding[];
    advisories?: { code: string }[];
  };
};

export interface GuardPort {
  inspect(): Promise<{ head: string; profile: string; tool: string }>;
  run(base: string, policy: string, pin: string): Promise<{ exit: number; stdout: string }>;
}

function hash(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function requireState(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function decode<T>(raw: string): T {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('JSON du contrôle invalide.');
  }
}

function pathOK(p: string) {
  return (
    typeof p === 'string' &&
    /^[\p{L}\p{N}._/ @()+-]+$/u.test(p) &&
    p.split('/').every((s) => s && s !== '.' && s !== '..')
  );
}

const hex = /^[a-f0-9]{64}$/;
const codePattern = /^ARCH_[A-Z0-9_]+$/;

function approved(raw: string, files: Map<string, string>) {
  const p = decode<Policy>(raw);
  requireState(
    p?.version === 1 &&
      typeof p.base === 'string' &&
      /^[a-f0-9]{40}$/.test(p.base) &&
      pathOK(p.policy) &&
      hex.test(p.sha256) &&
      p.decisions &&
      typeof p.decisions === 'object' &&
      !Array.isArray(p.decisions),
    'Profil de confiance invalide. Vérifier la base, les règles et les décisions.',
  );
  requireState(
    files.get(p.policy) === p.sha256,
    'Règles absentes, exclues ou modifiées. Faire revoir le profil.',
  );
  const pins = Object.entries(p.decisions);
  requireState(
    pins.length > 0 && pins.length <= 200,
    'Il faut entre 1 et 200 décisions approuvées.',
  );
  for (const [path, pin] of pins) {
    requireState(
      pathOK(path) && path !== p.policy && typeof pin === 'string' && hex.test(pin),
      'Décision invalide dans le profil.',
    );
    requireState(files.get(path) === pin, `Décision absente, exclue ou modifiée · ${path}`);
  }
  if (p.dette !== undefined) {
    requireState(
      p.dette && typeof p.dette === 'object' && !Array.isArray(p.dette),
      'Dette approuvée invalide.',
    );
    for (const [key, limit] of Object.entries(p.dette)) {
      const at = key.indexOf(' ');
      requireState(
        codePattern.test(key.slice(0, at)) &&
          pathOK(key.slice(at + 1)) &&
          Number.isSafeInteger(limit) &&
          limit > 0,
        'Dette approuvée invalide.',
      );
    }
  }
  return p;
}

function findings(items: Finding[]) {
  requireState(Array.isArray(items), 'Liste des écarts absente.');
  return items.map((f) => {
    requireState(
      typeof f?.code === 'string' &&
        codePattern.test(f.code) &&
        pathOK(f.file) &&
        (f.line === undefined || (Number.isSafeInteger(f.line) && f.line >= 0)),
      'Diagnostic non reconnu.',
    );
    return { code: f.code, file: f.file, line: f.line ?? 0 };
  });
}

export function refusedDebt(inherited: Finding[], p: Pick<Policy, 'dette'>) {
  // Un fichier qui dépasse son plafond redevient bloquant en entier.
  const count = new Map<string, number>();
  const debt = (f: Finding) => `${f.code} ${f.file}`;
  for (const f of inherited) count.set(debt(f), (count.get(debt(f)) ?? 0) + 1);
  return inherited.filter((f) => {
    const limit = p.dette && Object.hasOwn(p.dette, debt(f)) ? (p.dette[debt(f)] ?? 0) : 0;
    return (count.get(debt(f)) ?? 0) > limit;
  });
}

function evidence(
  output: { exit: number; stdout: string },
  p: Policy,
  head: string,
  files: Map<string, string>,
) {
  const data = decode<Result>(output.stdout);
  const r = data?.result;
  requireState(
    (output.exit === 0 || output.exit === 10) &&
      data?.schema_version === 2 &&
      data.command === 'architecture.delta' &&
      data.exit_code === output.exit &&
      data.status === (output.exit === 0 ? 'pass' : 'failed') &&
      r?.base_commit === p.base &&
      r.head_commit === head &&
      r.policy_sha256 === p.sha256 &&
      r.current_tree === 'working-tree',
    'Contrôle DevDoctor non vérifiable. Vérifier la base Git, le moteur et les fournisseurs d’analyse.',
  );
  const inv = r.current?.inventory;
  // Nommer les fichiers en cause. Les chemins viennent du projet et restent des données.
  const outside = [
    inv?.unclassified_paths,
    inv?.unsupported_paths,
    inv?.limited_paths,
    inv?.rejected_paths,
  ]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .filter((path): path is string => typeof path === 'string')
    .map((path) => path.replace(/\p{Cc}|\p{Cf}/gu, '?').slice(0, 200));
  requireState(
    inv?.scope_status === 'complete' &&
      data.coverage_status === 'complete' &&
      inv.checked_files > 0 &&
      Array.isArray(inv.checked_paths) &&
      inv.checked_paths.length === inv.checked_files &&
      new Set(inv.checked_paths).size === inv.checked_files &&
      [inv.unclassified_files, inv.rejected_files, inv.limited_files, inv.unsupported_files].every(
        (n) => n === 0,
      ),
    `Couverture DevDoctor incomplète. Vérifier les groupes et les exclusions.${
      outside.length
        ? ` Hors des règles · ${outside.slice(0, 5).join(', ')}${outside.length > 5 ? ` et ${outside.length - 5} autres` : ''}`
        : ''
    }`,
  );
  requireState(
    inv.checked_paths.every((path) => files.has(path)),
    'Un fichier contrôlé par DevDoctor échappe à la mémoire. Vérifier les exclusions.',
  );
  const added = findings(r.new);
  const inherited = findings(r.existing);
  const resolved = findings(r.resolved);
  const refused = refusedDebt(inherited, p);
  const codes = (r.advisories ?? []).map((a) => a.code);
  requireState(
    codes.every((code) => typeof code === 'string' && codePattern.test(code)) &&
      r.current.violations === added.length + inherited.length &&
      Number.isSafeInteger(r.current.waived) &&
      r.current.waived >= 0 &&
      (output.exit !== 0 || !added.length),
    'Résultats DevDoctor incohérents.',
  );
  return {
    checked: inv.checked_files,
    paths: inv.checked_paths,
    waived: r.current.waived,
    added,
    inherited,
    refused,
    resolved,
    codes,
  };
}

// Même empreinte, donc mêmes sources, règles, outil et révision : inutile de
// relancer une analyse déterministe pour prouver que rien n'a bougé.
export async function currentFingerprint(memory: MemoryPort, doctor: GuardPort) {
  const start = await doctor.inspect();
  const state = await resumeMemory(memory);
  requireState(state.snapshot && state.journal, 'Mémoire absente.');
  return {
    fingerprint: hash([
      start,
      state.journal,
      [...state.snapshot].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ]),
    snapshot: state.snapshot,
    profile: start.profile,
  };
}

export async function guard(memory: MemoryPort, doctor: GuardPort, expected = '') {
  const start = await doctor.inspect();
  const before = await resumeMemory(memory);
  requireState(before.snapshot && before.last && before.journal, 'Mémoire absente.');
  const profile = approved(start.profile, before.snapshot);
  const output = await doctor.run(profile.base, profile.policy, profile.sha256);
  const after = await resumeMemory(memory);
  const end = await doctor.inspect();
  const fingerprint = hash([
    start,
    before.journal,
    [...before.snapshot].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ]);
  requireState(
    after.snapshot &&
      hash([
        end,
        after.journal,
        [...after.snapshot].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ]) === fingerprint,
    'État modifié pendant le contrôle. Recommencer.',
  );
  const result = evidence(output, profile, start.head, before.snapshot);
  const stale = expected !== '' && expected !== fingerprint;
  const blocked = output.exit !== 0 || result.added.length + result.refused.length > 0;
  const decision = blocked ? 'blocked' : stale ? 'stale' : before.changed ? 'review' : 'pass';
  const exit = blocked ? 10 : stale ? 14 : before.changed ? 11 : 0;
  const instruction = {
    blocked:
      'Corriger les écarts puis relancer le contrôle. Ne pas modifier les règles pour le faire passer.',
    stale: 'Preuve périmée. Relire le dossier et demander une nouvelle validation.',
    review: 'Examiner les changements et rejouer les tests avant d’enregistrer le nouveau bilan.',
    pass: 'Poursuivre la tâche dans le périmètre contrôlé. Vérifier séparément les tests métier.',
  }[decision];
  const details = [...result.added, ...result.refused].slice(0, 30);
  const tolerated = result.inherited.length - result.refused.length;
  const report = {
    schema: 'contextforge.guard.v1',
    decision,
    exit,
    instruction,
    stale,
    fingerprint,
    head: start.head,
    base: profile.base,
    policy: profile.sha256,
    tool: start.tool,
    approvedDecisions: Object.keys(profile.decisions),
    checked: result.checked,
    added: result.added.length,
    inherited: result.inherited.length,
    tolerated,
    resolved: result.resolved.length,
    waived: result.waived,
    advisories: result.codes,
    findings: details,
    changed: before.changed,
    changedPaths: before.changes.slice(0, 50).map((path) => path.replace(/\p{Cc}|\p{Cf}/gu, '?')),
    untrustedNotes: before.last,
    openReserves: before.reserves,
    testsVerified: false,
  };
  const markdown = [
    `# DevDoctor · ${decision.toUpperCase()}`,
    '',
    instruction,
    '',
    `Révision · ${start.head}`,
    '',
    `Base · ${profile.base}`,
    '',
    `Règles · ${profile.sha256}`,
    '',
    `Empreinte de reprise · ${fingerprint}`,
    '',
    `Fichiers contrôlés · ${result.checked} · Décisions vérifiées · ${report.approvedDecisions.length}`,
    `Nouveaux écarts · ${report.added} · Hérités · ${report.inherited} dont acceptés ${tolerated} · Résolus · ${report.resolved} · Dérogations · ${report.waived}`,
    '',
    ...details.map((f) => `    ${f.code} · ${f.file} · ligne ${f.line}`),
    ...(report.added + result.refused.length > 30 ? ['Liste limitée à 30 écarts.'] : []),
    ...result.codes.map((c) => `    Avis · ${c}`),
    '',
    before.markdown,
  ].join('\n');
  return { report, markdown, snapshot: before.snapshot, paths: result.paths };
}
