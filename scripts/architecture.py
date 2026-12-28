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
PIN = '82b725801b4d41289fa727ff1fcfefa7885a24abf7f316ca54e1fa749e88d2f9'
ROOT = Path(__file__).resolve().parents[1]
DECISION_PINS = {
    'ADR-007': '6358312efc049eb109e36fa7f3760c108ae8cbc267f45596e0aa0d2c7f45b6b3',
    'ADR-006': '36a1d4e60b2104698538f939e5728a2086c7b49bc523f10b0efc00116465c8b8',
    'ADR-005': 'c641408a6931a8e74d7844559fe3c65b5193f3f8e629ad16538e310af26fc5c9',
    'ADR-004': 'a6c571449f3c4479c6fb5f153b6883d4d278bf2c005c7d5983040ef918edc70b',
    'ADR-001': '10a3e811ea4b68f42e5873f106044523b30d39e1f0151d1f740cb125f9e2e959',
    'ADR-002': 'be16dcc755f93e1438b7a8ee60b706e995682561644e04a5ef69d89981c1e03f',
    'ADR-003': 'da34a5e0dd0ac8dca8caac95850f2620d5d9826d1d1af83d6fa31c8fb92a7536',
}
DECISIONS = (
    ('ADR-007', 'adr-007-dette-et-reserves.md', 'Conserver les réserves et borner les écarts hérités.'),
    ('ADR-006', 'adr-006-mission.md', 'Exiger des preuves distinctes du bilan de session.'),
    ('ADR-005', 'adr-005-verified-resume.md', 'Recalculer les contrôles à chaque reprise.'),
    ('ADR-004', 'adr-004-project-memory.md', 'Séparer notes locales et observations vérifiables.'),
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
    state=checked(['git','status','--porcelain','-z','--untracked-files=normal'])
    changed=checked(['git','diff','--no-ext-diff','--name-only','-z',args.base,'HEAD','--'])
    lines=['# Reprise de ContextForge', '', 'Contrôle de développement. Livraison non certifiée.',
           '', f'- Référence Git `{args.base}`', f'- Révision observée `{head}`',
           f'- Règles SHA-256 `{args.sha256}`', '', '## Décisions à relire', '']
    lines[6:6]=[f'- Chemins modifiés entre les commits · {len([n for n in changed.split(chr(0)) if n])}',
                '- Modifications locales · '+('présentes' if state else 'aucune détectée par Git')]
    missing=False
    for key, name, intent in DECISIONS:
        rel='docs/decisions/'+name
        file=ROOT/rel
        present=file.is_file() and not file.is_symlink() and ROOT in file.resolve().parents and file.stat().st_size > 0
        stamp=hashlib.sha256(file.read_bytes()).hexdigest() if present else 'ABSENTE'
        lines.append(f'- {key} · {intent}  \n  `{rel}`  \n  `{stamp}`')
        if stamp != DECISION_PINS[key]:
            lines.append(f'  Décision {key} absente ou modifiée. Revue humaine requise.')
            missing=True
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
    lines.append(f"- Exclusions déclarées · {inv['excluded_files']} · répertoires techniques écartés · {inv['excluded_directory_count']}")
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
    sys.stdout.buffer.write(text.encode("utf8"))
    return status

if __name__=='__main__':
    try:
        sys.exit(main())
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print('Contrôle incomplet ·', str(e),file=sys.stderr)
        sys.exit(14)
