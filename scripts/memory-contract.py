"""Run the bundled CLI in a new process on every invocation."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys

cli = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1]/'apps/cli/dist/memoire.cjs'

def call(folder, action, *args, code=0):
    p = subprocess.run(['node', str(cli), action, '--root', str(folder), *args],
                       capture_output=True, timeout=30, encoding='utf8')
    assert p.returncode == code, (action, code, p.returncode, p.stdout, p.stderr)
    return p.stdout+p.stderr

with TemporaryDirectory() as temp:
    root = Path(temp)/'École test'
    adr = root/'docs/decisions/adr-001.md'
    adr.parent.mkdir(parents=True)
    source = root/'fees.ts'
    source.write_text('const amount=123;')
    adr.write_text('Version A')
    (root/'.env').write_text('ignored')
    (root/'secrets.json').write_text('ignored')
    (root/'secret-local.ts').write_text('ignored')
    (root/'secret-masking.test.ts').write_text('export const example = 1')
    (root/'.gitignore').write_text('omit/\n.contextforge/\n')
    (root/'omit').mkdir()
    (root/'omit/test.ts').write_text('excluded')
    db = root/'.contextforge/memory-v1.json'
    args=['--task','Finance','--done','Lecture','--next','Tester le solde']
    empty = Path(temp)/'vide'
    empty.mkdir()
    call(empty,'save',*args,code=14)
    assert not (empty/'.contextforge').exists()
    assert 'Aucune étape' in call(root,'resume',code=14)
    call(root,'save',*args,'--checks','token=EXEMPLE_NON_VALIDE',code=14)
    call(root,'save',code=14)
    assert not db.exists()
    call(root,'save',*args,'--decision','Domaine isolé','--checks','non exécutés')
    raw=db.read_bytes()
    assert b'secret-masking.test.ts' in raw
    for excluded in (b'secrets.json',b'secret-local.ts',b'amount',b'Version A',b'omit/test',b'.env',str(root).encode()):
        assert excluded not in raw
    (root/'omit/test.ts').unlink()
    assert 'Tester le solde' in call(root,'resume')
    adr.write_text('Version B')
    source.write_text('const amount=124;')
    (root/'new.py').touch()
    report = call(root,'resume',code=10)
    assert 'Écarts · 3' in report and 'Modifié · docs/decisions/adr-001.md' in report
    assert 'Ajouté · new.py' in report and 'Modifié · fees.ts' in report
    assert db.read_bytes()==raw
    source.unlink()
    assert 'Retiré du périmètre · fees.ts' in call(root,'resume',code=10)
    lock=db.with_name('memory-v1.lock')
    lock.touch()
    call(root,'save',*args,code=14)
    lock.unlink()
    assert db.read_bytes()==raw
    call(root,'save',*args,'--blocker','Revoir le contrat')
    assert 'Domaine isolé' in call(root,'resume')
    history=call(root,'history')
    assert 'Étape 1' in history and 'Étape 2' in history and 'Revoir le contrat' in history
    other=Path(temp)/'autre'
    (other/'.contextforge').mkdir(parents=True)
    (other/'.contextforge'/db.name).write_bytes(raw)
    call(other,'resume',code=14)
    bad=raw.replace(b'Finance',b'Xinance')
    db.write_bytes(bad)
    call(root,'resume',code=14)
    call(root,'save',*args,code=14)
    assert db.read_bytes()==bad and adr.read_text()=='Version B'
    if sys.platform!='win32':
        db.unlink()
        db.symlink_to(adr)
        call(root,'save',*args,code=14)
        assert adr.read_text()=='Version B'
    print('PASS - fresh processes, decisions, changes, history, exclusions, isolation, lock, integrity')
