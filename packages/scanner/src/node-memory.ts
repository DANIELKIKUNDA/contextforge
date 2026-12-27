import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MemoryPort } from '@contextforge/core';
import { loadContextforgeIgnore } from './contextforge-ignore-loader.js';
import { isDefaultExcludedDir } from './default-exclusions.js';
import { loadGitignore } from './gitignore-loader.js';

const maxJournal = 8 * 1024 * 1024;
const tracked =
  /\.(?:[cm]?[jt]sx?|vue|svelte|py|java|kt|cs|csproj|go|rs|dart|php|swift|rb|c|cpp|h|sql|mdx?|ya?ml|toml|jsonc?|html|css|scss|xml|sh|ps1)$|(^|\/)(Dockerfile|Makefile|\.gitignore|\.contextforgeignore)$/i;
const privateName =
  /^(\.env($|\.)|\.venv$|venv$|__pycache__$|\.ssh$|\.aws$|\.idea$|\.vscode-test$|credentials[.-]|secrets?(?!-[\w.-]+\.(?:test|spec)\.[jt]sx?$)[.-]|service.account[.-])/i;

async function inspect(path: string) {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error('Lien symbolique interdit pour la mémoire.');
    return stat;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

export class NodeMemory implements MemoryPort {
  private readonly root: string;
  private readonly dir: string;
  private readonly path: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.dir = join(this.root, '.contextforge');
    this.path = join(this.dir, 'memory-v1.json');
  }

  async identity() {
    return realpath(this.root);
  }

  async read() {
    if (!(await inspect(this.root))?.isDirectory()) throw new Error('Dossier projet introuvable.');
    const dir = await inspect(this.dir);
    if (!dir) return undefined;
    if (!dir.isDirectory()) throw new Error('Dossier mémoire invalide.');
    const file = await inspect(this.path);
    if (!file) return undefined;
    if (!file.isFile() || file.size > maxJournal || file.nlink !== 1)
      throw new Error('Fichier mémoire invalide.');
    return readFile(this.path, 'utf8');
  }

  async replace(before: string | undefined, content: string) {
    if (Buffer.byteLength(content) > maxJournal)
      throw new Error('Limite du journal atteinte (8 Mio).');
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await inspect(this.dir);
    const lock = join(this.dir, 'memory-v1.lock');
    const tmp = join(this.dir, `${randomUUID()}.tmp`);
    const guard = await open(lock, 'wx', 0o600);
    try {
      if ((await this.read()) !== before)
        throw new Error('Mémoire modifiée en parallèle. Recommencer.');
      const handle = await open(tmp, 'wx', 0o600);
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, this.path);
    } finally {
      await unlink(tmp).catch(() => undefined);
      await guard.close();
      await unlink(lock);
    }
  }

  async snapshot(): Promise<[string, string][]> {
    for (const name of ['.gitignore', '.contextforgeignore']) {
      const stat = await inspect(join(this.root, name));
      if (stat && (!stat.isFile() || stat.size > 1048576))
        throw new Error('Fichier d’exclusions invalide.');
    }
    const git = loadGitignore(this.root);
    const cf = loadContextforgeIgnore(this.root);
    const files: [string, string][] = [];
    const root = this.root;
    let total = 0;
    async function walk(dir: string) {
      for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
        if (
          item.isSymbolicLink() ||
          isDefaultExcludedDir(item.name.toLowerCase()) ||
          privateName.test(item.name)
        )
          continue;
        const rel = dir ? `${dir}/${item.name}` : item.name;
        const key = item.isDirectory() ? `${rel}/` : rel;
        if (git?.ignores(key) || cf?.ignores(key)) continue;
        if (item.isDirectory()) {
          await walk(rel);
        } else if (item.isFile() && tracked.test(rel)) {
          const path = join(root, rel);
          const stat = await inspect(path);
          if (!stat?.isFile() || files.length >= 20000 || total + stat.size > 536870912)
            throw new Error(
              'Inventaire interrompu. Vérifier les fichiers et les exclusions (20 000 fichiers ou 512 Mio maximum).',
            );
          total += stat.size;
          const handle = await open(path, 'r');
          try {
            const hash = createHash('sha256');
            for await (const chunk of handle.createReadStream({ autoClose: false }))
              hash.update(chunk);
            const after = await handle.stat();
            if (
              after.size !== stat.size ||
              after.mtimeMs !== stat.mtimeMs ||
              after.ino !== stat.ino
            )
              throw new Error('Fichier modifié pendant la lecture. Recommencer.');
            files.push([rel, hash.digest('hex')]);
          } finally {
            await handle.close();
          }
        }
      }
    }
    await walk('');
    return files;
  }
}
