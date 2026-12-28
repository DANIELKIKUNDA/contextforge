import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { MissionPort } from '@contextforge/core';

const run = promisify(execFile);
// Le code contrôlé partage le processus du test. Figer les assertions et node:test
// avant son chargement empêche de les neutraliser. Barrière partielle, voir la documentation.
const seal = `data:text/javascript;base64,${Buffer.from(
  "import{createRequire}from'node:module';const r=createRequire(process.execPath);" +
    "for(const m of['node:assert','node:assert/strict','node:test']){const v=r(m);" +
    'for(const x of[v,v.strict])if(x)Object.freeze(x);}',
).toString('base64')}`;
function environment() {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'TMPDIR',
    'HOME',
    'USERPROFILE',
    'LANG',
    'PATHEXT',
    'COMSPEC',
    'LOCALAPPDATA',
    'APPDATA',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

export class NodeMission implements MissionPort {
  private readonly root: string;
  private readonly contract: string;
  constructor(root: string, contract: string) {
    this.root = resolve(root);
    this.contract = contract;
  }

  private async outside(path: string) {
    if (!isAbsolute(path)) throw new Error('Contrat absolu externe requis.');
    const actual = await realpath(path);
    const info = await lstat(path);
    const delta = relative(await realpath(this.root), actual);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size > 1048576 ||
      !(isAbsolute(delta) || delta.startsWith(`..${sep}`))
    )
      throw new Error('Fichier de confiance invalide ou situé dans le projet.');
    return actual;
  }

  async readPlan() {
    const file = await this.outside(this.contract);
    return readFile(file, 'utf8');
  }

  async testSource(name: string) {
    const file = await this.outside(join(dirname(this.contract), name));
    return readFile(file, 'utf8');
  }

  async test(name: string, pin: string) {
    const file = await this.outside(join(dirname(this.contract), name));
    if (
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex') !== pin
    )
      throw new Error('Test modifié.');
    try {
      const { stdout } = await run(process.execPath, ['--test', '--test-reporter=tap', file], {
        cwd: dirname(file),
        env: {
          ...environment(),
          CF_PROJECT: this.root,
          CF_CLI: process.argv[1],
          NODE_OPTIONS: `--import=${seal}`,
        },
        timeout: 60000,
        windowsHide: true,
        maxBuffer: 1048576,
      });
      return stdout;
    } catch (error) {
      // Un échec de test garde sa sortie : elle nomme les cas en échec. Une interruption, non.
      const failure = error as { code?: unknown; stdout?: unknown };
      return failure.code === 1 && typeof failure.stdout === 'string' ? failure.stdout : '';
    }
  }

  // Empreinte Git après les filtres du dépôt (fins de ligne), comme le ferait « git add ».
  private async filtered(paths: string[]) {
    const hashes: string[] = [];
    let batch: string[] = [];
    let size = 0;
    const flush = async () => {
      if (!batch.length) return;
      const { stdout } = await run('git', ['-C', this.root, 'hash-object', '--', ...batch], {
        env: environment(),
        maxBuffer: 8388608,
        timeout: 60000,
        windowsHide: true,
      });
      hashes.push(...stdout.trim().split(/\r?\n/));
      batch = [];
      size = 0;
    };
    for (const path of paths) {
      if (size + path.length > 16000) await flush();
      batch.push(path);
      size += path.length + 3;
    }
    await flush();
    return hashes;
  }

  async indexed(files: Map<string, string>) {
    const git = async (args: string[]) =>
      (
        await run('git', ['-C', this.root, ...args], {
          env: environment(),
          maxBuffer: 8388608,
          timeout: 30000,
          windowsHide: true,
        })
      ).stdout;
    const entries = await git(['ls-files', '--stage', '-z']);
    const index = new Map<string, string>();
    for (const row of entries.split('\0')) {
      if (!row) continue;
      const parts = /^([0-9]+) ([a-f0-9]{40}) 0\t(.+)$/s.exec(row);
      if (!parts || !parts[2] || !parts[3]) return false;
      index.set(parts[3], parts[2]);
    }
    if (
      (await git(['diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', '--'])).length ||
      (await git(['ls-files', '--others', '--exclude-standard', '-z'])).length
    )
      return false;
    const converted: string[] = [];
    for (const [rel, sha] of files) {
      const file = join(this.root, rel);
      const info = await lstat(file);
      if (!info.isFile() || !index.has(rel)) return false;
      const blob = createHash('sha1').update(`blob ${info.size}\0`);
      const content = createHash('sha256');
      for await (const chunk of createReadStream(file)) {
        blob.update(chunk);
        content.update(chunk);
      }
      if (content.digest('hex') !== sha) return false;
      if (blob.digest('hex') !== index.get(rel)) converted.push(rel);
    }
    const hashes = await this.filtered(converted);
    if (hashes.length !== converted.length) return false;
    if (converted.some((rel, i) => hashes[i] !== index.get(rel))) return false;
    return entries === (await git(['ls-files', '--stage', '-z']));
  }
}
