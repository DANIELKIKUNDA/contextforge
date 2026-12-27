import { parseArgs } from 'node:util';
import { guard, mission, resumeMemory, saveMemory } from '@contextforge/core';
import { NodeGuard, NodeMemory, NodeMission } from '@contextforge/scanner';
import { SecurityScanner } from '@contextforge/security';

async function main() {
  const option = { type: 'string', default: '' } as const;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: option,
      contract: option,
      pin: option,
      sender: option,
      recipient: option,
      interval: { type: 'string', default: '30' },
      cycles: { type: 'string', default: '0' },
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
    ![
      'save',
      'resume',
      'history',
      'guard',
      'watch',
      'verify',
      'integrate',
      'handoff',
      'accept',
    ].includes(action ?? '') ||
    !values.root.trim()
  ) {
    throw new Error(
      'Usage · node memoire.cjs save|resume|history|guard|watch|verify|integrate|handoff|accept --root CHEMIN [--task ... --done ... --next ... --decision ... --checks ... --blocker ...] [--doctor ... --profile ... --expect ... --json]',
    );
  }
  const port = new NodeMemory(values.root);
  if (action && ['verify', 'integrate', 'handoff', 'accept'].includes(action)) {
    const result = await mission(
      port,
      new NodeGuard(values.root, values.doctor, values.profile),
      new NodeMission(values.root, values.contract),
      { ...values, mode: action },
    );
    console.log(JSON.stringify(result));
    process.exitCode = result.exit;
    return;
  }
  if (values.contract || values.pin || values.sender || values.recipient)
    throw new Error('Options de mission inattendues.');
  if (action === 'watch') {
    const interval = Number(values.interval);
    const cycles = Number(values.cycles);
    if (
      !Number.isSafeInteger(interval) ||
      interval < 2 ||
      interval > 3600 ||
      !Number.isSafeInteger(cycles) ||
      cycles < 0
    )
      throw new Error('Intervalle de 2 à 3600 secondes, nombre de cycles positif ou nul.');
    const doctor = new NodeGuard(values.root, values.doctor, values.profile);
    for (let i = 1; !cycles || i <= cycles; i++) {
      try {
        const result = await guard(port, doctor);
        console.log(JSON.stringify({ cycle: i, at: new Date().toISOString(), ...result.report }));
        process.exitCode = result.report.exit;
      } catch {
        console.log(
          JSON.stringify({ cycle: i, decision: 'unverified', exit: 14, testsVerified: false }),
        );
        process.exitCode = 14;
      }
      if (!cycles || i < cycles)
        await new Promise((resolve) => setTimeout(resolve, interval * 1000));
    }
    return;
  }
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
  if (
    process.argv.includes('--json') ||
    ['verify', 'integrate', 'handoff', 'accept'].includes(process.argv[2] ?? '')
  )
    console.log(
      JSON.stringify({
        schema: ['verify', 'integrate', 'handoff', 'accept'].includes(process.argv[2] ?? '')
          ? 'contextforge.mission.v1'
          : 'contextforge.guard.v1',
        decision: 'unverified',
        exit: 14,
        instruction: message,
        testsVerified: false,
      }),
    );
  else console.error(message);
  process.exitCode = 14;
});
