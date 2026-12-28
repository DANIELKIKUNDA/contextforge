import { createHash } from 'node:crypto';
import { currentFingerprint, guard } from './guard.js';
import type { GuardPort } from './guard.js';
import type { MemoryPort } from './project-memory.js';

export interface MissionPort {
  readPlan(): Promise<string>;
  testSource(name: string): Promise<string>;
  test(name: string, pin: string): Promise<string>;
  indexed(files: Map<string, string>): Promise<boolean>;
}
type Link = {
  id: string;
  decision: string;
  sources: string[];
  test: string;
  sha256: string;
  count: number;
  cases: string[];
};
type Plan = { version: 1; profile: string; requirements: Link[] };
export type MissionOptions = {
  mode: string;
  pin: string;
  sender: string;
  recipient: string;
  expect: string;
};
const hex = /^[a-f0-9]{64}$/;
const label = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
function digest(s: string) {
  return createHash('sha256').update(s).digest('hex');
}
function demand(state: unknown, message: string): asserts state {
  if (!state) throw new Error(message);
}

function plan(raw: string, pin: string, profile: string) {
  demand(
    hex.test(pin) && digest(raw) === pin,
    'Contrat absent ou empreinte différente de la référence.',
  );
  let data: Plan;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Contrat JSON invalide.');
  }
  demand(
    data?.version === 1 &&
      data.profile === digest(profile) &&
      Array.isArray(data.requirements) &&
      data.requirements.length > 0 &&
      data.requirements.length <= 50,
    'Profil non lié au contrat ou exigences absentes.',
  );
  const ids = new Set<string>();
  const tests = new Set<string>();
  for (const r of data.requirements) {
    demand(
      r &&
        typeof r.id === 'string' &&
        label.test(r.id) &&
        !ids.has(r.id) &&
        typeof r.decision === 'string' &&
        Array.isArray(r.sources) &&
        r.sources.length > 0 &&
        r.sources.length <= 50 &&
        r.sources.every(
          (p) =>
            typeof p === 'string' && p.length > 0 && p.length <= 500 && !/\p{Cc}|\p{Cf}/u.test(p),
        ) &&
        typeof r.test === 'string' &&
        /^[A-Za-z0-9_-]{1,80}\.test\.cjs$/.test(r.test) &&
        !tests.has(r.test.toLowerCase()) &&
        typeof r.sha256 === 'string' &&
        hex.test(r.sha256) &&
        Number.isSafeInteger(r.count) &&
        r.count >= 1 &&
        Array.isArray(r.cases) &&
        r.cases.length === r.count &&
        new Set(r.cases).size === r.count &&
        r.cases.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 120),
      'Exigence ambiguë, doublon ou test invalide.',
    );
    ids.add(r.id);
    tests.add(r.test.toLowerCase());
  }
  return data.requirements;
}

function passed(tap: string, count: number, cases: string[]) {
  const results = tap.split(/\r?\n/).filter((line) => /^ok \d+ - /.test(line));
  if (results.length !== count) return false;
  const titles = new Set(results.map((line) => line.replace(/^ok \d+ - /, '')));
  if (!cases.every((name) => titles.has(name))) return false;
  for (const [name, n] of [
    ['tests', count],
    ['pass', count],
    ['fail', 0],
    ['skipped', 0],
    ['todo', 0],
    ['cancelled', 0],
  ] as const) {
    const rows = tap.split(/\r?\n/).filter((row) => row.startsWith(`# ${name} `));
    if (rows.length !== 1 || rows[0] !== `# ${name} ${n}`) return false;
  }
  return !/^not ok /m.test(tap);
}

// Première ligne utile de l'erreur. Texte produit par le test : une donnée, jamais une consigne.
function cause(tap: string) {
  if (!tap) return 'Test interrompu, trop long ou sans résultat.';
  const lines = tap.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s+error:/.test(l));
  if (at < 0) return '';
  const head = (lines[at] ?? '').replace(/^\s+error:\s*/, '');
  const text = /^[|>]-?$/.test(head)
    ? (lines.slice(at + 1).find((l) => l.trim()) ?? '')
    : head.replace(/^['"]|['"]$/g, '');
  return text
    .trim()
    .replace(/\p{Cc}|\p{Cf}/gu, ' ')
    .slice(0, 240);
}

function failures(tap: string, cases: string[]) {
  const ok = new Set(
    tap
      .split(/\r?\n/)
      .filter((line) => /^ok \d+ - /.test(line))
      .map((line) => line.replace(/^ok \d+ - /, '')),
  );
  return cases.filter((name) => !ok.has(name));
}

export async function mission(
  memory: MemoryPort,
  doctor: GuardPort,
  io: MissionPort,
  options: MissionOptions,
) {
  const { mode, pin, sender, recipient, expect } = options;
  demand(['verify', 'integrate', 'handoff', 'accept'].includes(mode), 'Mode de mission inconnu.');
  const transfer = mode === 'handoff' || mode === 'accept';
  if (transfer)
    demand(
      label.test(sender) && label.test(recipient) && sender !== recipient,
      'Deux identifiants de session distincts sont nécessaires.',
    );
  if (mode === 'accept') demand(hex.test(expect), 'Empreinte de passage requise.');
  else demand(!expect, 'Utiliser accept pour comparer une transmission.');
  const context = await doctor.inspect();
  const links = plan(await io.readPlan(), pin, context.profile);
  const before = await guard(memory, doctor);
  const report = before.report;
  const base = { schema: 'contextforge.mission.v1', mode, contract: pin, architecture: report };
  const fail = (decision: string, exit: number, instruction: string) => ({
    ...base,
    decision,
    exit,
    instruction,
    testsVerified: false,
  });
  if (report.exit === 10) return fail('blocked', 10, 'Corriger les dépendances interdites.');
  const key = digest(JSON.stringify(['v1', sender, recipient, pin, report.fingerprint]));
  if (mode === 'accept' && key !== expect)
    return fail('stale', 14, 'Session, contrat ou projet différent du passage attendu.');
  const checked = new Set(before.paths);
  const matrix = links.map((r) => ({
    id: r.id,
    decision: r.decision,
    sources: r.sources,
    test: r.test,
    expected: r.count,
    cases: r.cases,
    linked:
      report.approvedDecisions.includes(r.decision) &&
      r.sources.every((p) => checked.has(p) && before.snapshot.has(p)),
    status: 'pending',
    failed: [] as string[],
    cause: '',
  }));
  const broken = matrix.filter((m) => !m.linked);
  if (broken.length)
    return {
      ...fail('missing', 12, 'Retrouver les sources ou les décisions absentes du périmètre.'),
      missing: broken.map((m) => m.id),
    };
  const inspectTests = async () => {
    for (const r of links)
      demand(digest(await io.testSource(r.test)) === r.sha256, `Test absent ou modifié · ${r.id}`);
  };
  await inspectTests();
  if (mode === 'integrate' && !(await io.indexed(before.snapshot)))
    return fail('index_mismatch', 14, 'Examiner les différences entre le disque et l’index Git.');
  for (const [i, r] of links.entries()) {
    const row = matrix[i];
    demand(row, 'Exigence absente.');
    const tap = await io.test(r.test, r.sha256);
    row.status = passed(tap, r.count, r.cases) ? 'pass' : 'failed';
    if (row.status !== 'pass') {
      row.failed = failures(tap, r.cases);
      row.cause = cause(tap);
    }
  }
  await inspectTests();
  demand(digest(await io.readPlan()) === pin, 'Contrat modifié pendant les essais.');
  const after = await currentFingerprint(memory, doctor);
  demand(
    after.fingerprint === report.fingerprint && after.profile === context.profile,
    'Projet ou profil modifié pendant les tests. Recommencer.',
  );
  if (mode === 'integrate' && !(await io.indexed(after.snapshot)))
    return fail('index_mismatch', 14, 'Index Git modifié pendant les tests.');
  if (matrix.some((m) => m.status !== 'pass'))
    return {
      ...fail(
        'regression',
        13,
        'Échec, test incomplet ou interrompu. Vérifier les exigences indiquées.',
      ),
      matrix,
    };
  const proof = {
    ...base,
    matrix,
    testsVerified: true,
    passedTests: links.reduce((acc, l) => acc + l.count, 0),
  };
  if (report.changed)
    return {
      ...proof,
      decision: 'review',
      exit: 11,
      instruction: 'Relire les changements puis enregistrer un bilan après revue.',
    };
  return {
    ...proof,
    decision: 'pass',
    exit: 0,
    instruction: 'Exigences déclarées vérifiées pour cet état.',
    ...(transfer ? { sender, recipient, receipt: key } : {}),
  };
}
