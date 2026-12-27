import { resumeMemory, saveMemory } from '@contextforge/core';
import type { MemoryNote } from '@contextforge/core';
import { NodeMemory } from '@contextforge/scanner';
import { SecurityScanner } from '@contextforge/security';
import type { ExtensionContext } from 'vscode';
import { commands, window, workspace } from 'vscode';

async function collect(): Promise<MemoryNote | undefined> {
  const prompts: [keyof MemoryNote, string][] = [
    ['task', 'Sur quelle tâche travailles-tu ?'],
    ['done', 'Quel travail est terminé ?'],
    ['next', 'Quelle est la prochaine action précise ?'],
    ['decision', 'Quelle décision faut-il conserver et pourquoi ? (facultatif)'],
    ['checks', 'Quels contrôles as-tu effectués et avec quel résultat ? (facultatif)'],
    ['blocker', 'Que reste-t-il à débloquer ? (facultatif)'],
  ];
  const note: MemoryNote = { task: '', done: '', next: '', decision: '', checks: '', blocker: '' };
  let i = 0;
  for (const [key, prompt] of prompts) {
    const value = await window.showInputBox({
      title: 'ContextForge · Étape locale ' + ++i + '/6 · Sans données sensibles',
      prompt,
      ignoreFocusOut: true,
      validateInput: (s) =>
        s.length > 600
          ? '600 caractères maximum'
          : !s.trim() && i <= 3
            ? 'Réponse obligatoire'
            : undefined,
    });
    if (value === undefined) return;
    note[key] = value.trim();
  }
  return note;
}

async function run(action: string) {
  const folders = workspace.workspaceFolders;
  if (!folders?.length || !workspace.isTrusted)
    throw new Error('Ouvrir un dossier local de confiance.');
  const folder = folders.length === 1 ? folders[0] : await window.showWorkspaceFolderPick();
  if (!folder) return;
  if (folder.uri.scheme !== 'file') throw new Error('Dossier local requis.');
  const port = new NodeMemory(folder.uri.fsPath);
  if (
    action !== 'memoryHistory' &&
    workspace.textDocuments.some(
      (d) =>
        d.isDirty && workspace.getWorkspaceFolder(d.uri)?.uri.toString() === folder.uri.toString(),
    )
  )
    throw new Error('Enregistrer les fichiers du projet avant le contrôle.');
  if (action === 'saveMemory') {
    const note = await collect();
    if (!note) return;
    const ok = await window.showWarningMessage(
      'Conserver ces notes en clair dans .contextforge/memory-v1.json ? Exclure ce dossier de Git et de tout partage.',
      { modal: true },
      'Enregistrer',
    );
    if (!ok) return;
    const result = await saveMemory(port, new SecurityScanner(), note);
    window.showInformationMessage(
      'Étape ' + result.number + ' enregistrée · ' + result.tracked + ' fichiers suivis.',
    );
    return;
  }
  const result = await resumeMemory(port, action === 'memoryHistory');
  const document = await workspace.openTextDocument({
    language: 'markdown',
    content: result.markdown,
  });
  await window.showTextDocument(document, { preview: false });
}

export function registerMemory(context: ExtensionContext) {
  for (const action of ['saveMemory', 'resumeMemory', 'memoryHistory']) {
    context.subscriptions.push(
      commands.registerCommand('contextForge.' + action, async () => {
        try {
          await run(action);
        } catch (error) {
          window.showErrorMessage(
            error instanceof Error && !('code' in error)
              ? error.message
              : 'Vérifier les droits, le dossier et le verrou local.',
          );
        }
      }),
    );
  }
}
