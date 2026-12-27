import { parseArgs } from 'node:util';
import { guard, resumeMemory, saveMemory } from '@contextforge/core';
import { NodeGuard, NodeMemory } from '@contextforge/scanner';
import { SecurityScanner } from '@contextforge/security';

async function main() {
  const option = { type: 'string', default: '' } as const;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: option,
      doctor: option,
      profile: option,
      expect: option,
      json: { type: 'boolean', default: false },
      task: option,
      done: option,
      next: option,
      decision: option,
      checks: option,
      blocker: option,
    },
  });
  const [action] = positionals;
  if (
    positionals.length !== 1 ||
    !['save', 'resume', 'history', 'guard'].includes(action ?? '') ||
    !values.root.trim()
  ) {
    throw new Error(
      'Usage · node memoire.cjs save|resume|history|guard --root CHEMIN [--task ... --done ... --next ... --decision ... --checks ... --blocker ...] [--doctor ... --profile ... --expect ... --json]',
    );
  }
  const port = new NodeMemory(values.root);
  if (action === 'guard') {
    const result = await guard(
      port,
      new NodeGuard(values.root, values.doctor, values.profile),
      values.expect,
    );
    process.stdout.write(values.json ? `${JSON.stringify(result.report)}\n` : result.markdown);
    process.exitCode = result.report.exit;
    return;
  }
  if (values.json || values.profile || values.expect || values.doctor)
    throw new Error('Options réservées à guard.');
  if (action === 'save') {
    const result = await saveMemory(port, new SecurityScanner(), values);
    console.log(`Étape ${result.number} enregistrée · ${result.tracked} fichiers suivis.`);
    return;
  }
  const result = await resumeMemory(port, action === 'history');
  process.stdout.write(result.markdown);
  if (result.changed) process.exitCode = 10;
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error && !('code' in error)
      ? error.message
      : 'Opération impossible. Vérifier les paramètres, le dépôt Git et les droits.';
  if (process.argv.includes('--json'))
    console.log(
      JSON.stringify({
        schema: 'contextforge.guard.v1',
        decision: 'unverified',
        exit: 14,
        instruction: message,
        testsVerified: false,
      }),
    );
  else console.error(message);
  process.exitCode = 14;
});
