import { parseArgs } from 'node:util';
import { resumeMemory, saveMemory } from '@contextforge/core';
import { NodeMemory } from '@contextforge/scanner';
import { SecurityScanner } from '@contextforge/security';

async function main() {
  const option = { type: 'string', default: '' } as const;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: option,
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
    !['save', 'resume', 'history'].includes(action ?? '') ||
    !values.root.trim()
  ) {
    throw new Error(
      'Usage · node memoire.cjs save|resume|history --root CHEMIN [--task ... --done ... --next ... --decision ... --checks ... --blocker ...]',
    );
  }
  const port = new NodeMemory(values.root);
  if (action === 'save') {
    const result = await saveMemory(port, new SecurityScanner(), values);
    console.log(
      'Étape ' + result.number + ' enregistrée · ' + result.tracked + ' fichiers suivis.',
    );
    return;
  }
  const result = await resumeMemory(port, action === 'history');
  process.stdout.write(result.markdown);
  if (result.changed) process.exitCode = 10;
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error && !('code' in error)
      ? error.message
      : 'Opération impossible. Vérifier les paramètres, les droits et le verrou local.',
  );
  process.exitCode = 14;
});
