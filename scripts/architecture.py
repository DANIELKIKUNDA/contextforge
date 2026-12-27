"""Offline architecture handoff. Run after pnpm build on a trusted checkout."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

BASE = '67bd4b217cc61e49c34abc5e78c3374b872bf0fa'
PIN = 'df82b36193a97b57905be2473eb979d50513e3336692562e83800d26b736d223'
ROOT = Path(__file__).resolve().parents[1]
DECISIONS = (
    ('ADR-001', 'adr-001-correct-packing-port-data-flow.md', 'Préserver les métriques du port de répartition.'),
    ('ADR-002', 'adr-002-context-pack-writer-payload.md', 'Transmettre au writer les contenus acceptés.'),
    ('ADR-003', 'adr-003-preview-evidence.md', 'Relier le contenu transmis à l’aperçu confirmé.'),
)

def checked(args):
    p = subprocess.run(args, cwd=ROOT, capture_output=True, timeout=180, check=True)
    return p.stdout.decode('utf8').strip()

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--devdoctor', default=os.getenv('DEVDOCTOR_BIN', 'devdoctor'))
    ap.add_argument('--base', default=BASE)
    ap.add_argument('--policy', type=Path, default=ROOT/'architecture/contextforge.yaml')
    ap.add_argument('--sha256', default=PIN)
    ap.add_argument('--output', type=Path, help='Nouveau fichier Markdown de reprise hors du dépôt')
    ap.add_argument('--contract', action='store_true', help='Exécuter aussi le test sur une copie de confiance déjà compilée')
    args = ap.parse_args()
    if args.output and (ROOT in args.output.resolve().parents or args.output.exists()):
        raise ValueError('Choisir un nouveau fichier externe.')
    policy = args.policy.read_bytes()
    if hashlib.sha256(policy).hexdigest() != args.sha256:
        raise ValueError('Règles différentes de la référence. Revue nécessaire.')
    binary=Path(args.devdoctor).resolve()
    provider=binary.parent/'providers/typescript.js'
    if binary.is_file() and provider.is_file() and ROOT not in provider.resolve().parents:
        os.environ.setdefault('DEVDOCTOR_TYPESCRIPT_MODULE',str(provider))
    head = checked(['git','rev-parse','HEAD'])
    lines=['# Reprise de ContextForge', '', 'Contrôle de développement. Livraison non certifiée.',
           '', f'- Référence Git `{args.base}`', f'- Révision observée `{head}`',
           f'- Règles SHA-256 `{args.sha256}`', '', '## Décisions à relire', '']
    missing=False
    for key, name, intent in DECISIONS:
        rel='docs/decisions/'+name
        file=ROOT/rel
        present=file.is_file() and not file.is_symlink() and ROOT in file.resolve().parents and file.stat().st_size > 0
        stamp=hashlib.sha256(file.read_bytes()).hexdigest() if present else 'ABSENTE'
        lines.append(f'- {key} · {intent}  \n  `{rel}`  \n  `{stamp}`')
        missing |= not present
    with tempfile.TemporaryDirectory(prefix='cf-policy-') as temp:
        path=Path(temp)/'approved.yaml'
        path.write_bytes(policy)
        result=subprocess.run([args.devdoctor,'--project',str(ROOT),'--format','agent-json',
                               '--base',args.base,'architecture','delta',str(path),args.sha256],
                              cwd=ROOT, capture_output=True, timeout=180)
    data=json.loads(result.stdout)
    report=data.get('result') or {}
    if not report:
        code=(data.get('error') or {}).get('details',{}).get('diagnostic_code','indisponible')
        raise ValueError('Analyse incomplète · '+str(code))
    if (result.returncode not in (0,10) or data.get('exit_code')!=result.returncode
            or report.get('head_commit')!=head or report.get('base_commit')!=args.base
            or report.get('policy_sha256')!=args.sha256 or not isinstance(report.get('new'),list)):
        raise ValueError('Analyse incomplète ou référence non vérifiée.')
    inv=report['current']['inventory']
    if not inv.get('checked_files'):
        raise ValueError('Aucun fichier contrôlé.')
    lines += ['', '## Périmètre et écarts', '',
              f"- Fichiers examinés · {inv['checked_files']} · couverture {inv['scope_status']}",
              f"- Non classés · {inv['unclassified_files']} · non pris en charge · {inv['unsupported_files']}",
              f"- Écarts hérités · {len(report['existing'])} · nouveaux · {len(report['new'])} · résolus · {len(report['resolved'])}"]
    for f in report['new'][:30]:
        lines.append(f"- {f['code']} · `{f['file']}` · ligne {f.get('line','?')}")
    if len(report['new'])>30:
        lines.append('Liste abrégée aux trente premiers constats.')
    incomplete=missing or inv['scope_status'] != 'complete'
    status=14 if incomplete else (10 if report['new'] or result.returncode else 0)
    scenario='Non exécuté. Prévoir le contrôle du comportement avant intégration.'
    if args.contract and not status:
        p=subprocess.run([sys.executable,'scripts/preview-contract.py'],cwd=ROOT,timeout=180,capture_output=True)
        if p.returncode:
            scenario='Échec du contrat. Examiner les sorties de scripts/preview-contract.py.'
            status=10
        else:
            scenario='Scénarios du contrat de génération réussis sur la compilation locale.'
    if head!=checked(['git','rev-parse','HEAD']):
        raise ValueError('Révision modifiée pendant le contrôle.')
    lines+=['','## Comportement et suite','',scenario,'',
            {0:'Relire les écarts hérités et les contrôles non couverts, puis lancer la CI.',
             10:'Corriger les écarts puis relancer sans changer la politique.',
             14:'Vérifier la couverture et les décisions manquantes avant la reprise.'}[status]]
    text='\n'.join(lines)+'\n'
    if args.output:
        with args.output.open('x',encoding='utf8') as out:
            out.write(text)
    print(text)
    return status

if __name__=='__main__':
    try:
        sys.exit(main())
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print('Contrôle incomplet ·', str(e),file=sys.stderr)
        sys.exit(14)
