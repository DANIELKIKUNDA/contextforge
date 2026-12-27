import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { GuardPort } from '@contextforge/core';

const execute = promisify(execFile);

async function external(root: string, path: string, max: number) {
  if (!isAbsolute(path)) throw new Error('Chemin absolu requis.');
  const stat = await lstat(path);
  const actual = await realpath(path);
  const rel = relative(root, actual);
  if (!stat.isFile() || stat.size > max || !(isAbsolute(rel) || rel.startsWith(`..${sep}`)))
    throw new Error('Sélectionner un fichier de confiance hors du projet.');
  return actual;
}

function environment() {
  const env = { ...process.env };
  for (const k of Object.keys(env))
    if (/^(GIT_|NODE_OPTIONS|NODE_PATH|DEVDOCTOR_|PYTHONPATH|PYTHONHOME)/i.test(k)) delete env[k];
  return env;
}

export class NodeGuard implements GuardPort {
  private readonly root: string;
  private readonly doctor: string;
  private readonly profile: string;

  constructor(root: string, doctor: string, profile: string) {
    this.root = resolve(root);
    this.doctor = doctor;
    this.profile = profile;
  }

  private async git(args: string[]) {
    const result = await execute('git', ['-C', this.root, ...args], {
      env: environment(),
      timeout: 15000,
      windowsHide: true,
    });
    return result.stdout.trim();
  }

  private async paths() {
    const root = await realpath(this.root);
    const doctor = await external(root, this.doctor, 128 * 1024 * 1024);
    if (basename(doctor) !== (process.platform === 'win32' ? 'devdoctor.exe' : 'devdoctor'))
      throw new Error('Sélectionner le binaire DevDoctor officiel.');
    const provider = await external(
      root,
      join(dirname(doctor), 'providers', 'typescript.js'),
      32 * 1024 * 1024,
    );
    const profile = await external(root, this.profile, 256 * 1024);
    return { doctor, provider, profile };
  }

  async inspect() {
    const { doctor, provider, profile } = await this.paths();
    if (
      (await realpath(await this.git(['rev-parse', '--show-toplevel']))) !==
      (await realpath(this.root))
    )
      throw new Error('Choisir la racine du dépôt Git.');
    const head = await this.git(['rev-parse', '--verify', 'HEAD']);
    if (!/^[0-9a-f]{40}$/.test(head)) throw new Error('Révision Git invalide.');
    const h = createHash('sha256');
    for (const path of [doctor, provider])
      h.update(
        createHash('sha256')
          .update(await readFile(path))
          .digest(),
      );
    return { head, profile: await readFile(profile, 'utf8'), tool: h.digest('hex') };
  }

  async run(base: string, policy: string, pin: string) {
    const { doctor, provider } = await this.paths();
    try {
      await this.git(['merge-base', '--is-ancestor', base, 'HEAD']);
    } catch {
      throw new Error('Base approuvée absente ou hors de la branche. Vérifier l’historique Git.');
    }
    const args = [
      '--project',
      this.root,
      '--format',
      'agent-json',
      '--base',
      base,
      'architecture',
      'delta',
      join(this.root, policy),
      pin,
    ];
    try {
      const { stdout } = await execute(doctor, args, {
        cwd: dirname(doctor),
        env: { ...environment(), DEVDOCTOR_TYPESCRIPT_MODULE: provider },
        timeout: 180000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
      return { exit: 0, stdout };
    } catch (err) {
      const failure = err as { code?: number; stdout?: string };
      if (failure.code === 10 && typeof failure.stdout === 'string')
        return { exit: 10, stdout: failure.stdout };
      throw new Error(
        'DevDoctor indisponible ou contrôle incomplet. Vérifier règles, couverture et dépendances.',
      );
    }
  }
}
