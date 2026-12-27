"""Exercise the real DevDoctor on a disposable clone of ContextForge."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

cli, doctor, evidence = map(lambda s: Path(s).resolve(), sys.argv[1:])
project = Path(__file__).resolve().parents[1]
evidence.mkdir(parents=True, exist_ok=True)

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)/'Projet de reprise'
    subprocess.run(['git','-c','core.autocrlf=false','clone','-q','--no-hardlinks',str(project),str(root)],check=True)
    profile = Path(tmp)/'approved.json'
    profile.write_bytes((root/'architecture/contextforge.guard.json').read_bytes())
    prefix = ['node',str(cli)]
    args = ['--root',str(root)]
    def save():
        subprocess.run(prefix+['save',*args,'--task','Reprise de ContextForge',
            '--done','Ajout de la commande guard',
            '--next','Vérifier les dépendances avant de poursuivre le travail',
            '--checks','Déclaration fictive de succès, à ne pas prendre comme preuve',
            '--decision','Une note ne peut pas approuver une règle.'],check=True,timeout=60)
    def check(label, expected, code, *extra):
        p = subprocess.run(prefix+['guard',*args,'--profile',str(profile),'--doctor',str(doctor),
                                    '--json',*extra],capture_output=True, encoding='utf8',timeout=220)
        print(label,p.returncode,p.stdout[:300],flush=True)
        data=json.loads(p.stdout)
        assert data['schema']=='contextforge.guard.v1' and data['testsVerified'] is False
        assert data['decision']==expected and data['exit']==p.returncode==code, data
        (evidence/(label+'.json')).write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
        return data
    check('00-sans-memoire','unverified',14)
    save()
    good=check('01-reprise','pass',0)
    assert good['checked']>200 and len(good['approvedDecisions'])==6
    proof=good['fingerprint']
    assert check('02-autre-session','pass',0,'--expect',proof)['fingerprint']==proof
    # Test a real user-facing behavior of the freshly built bundle against this clone.
    import hashlib
    def sha(file):
        return hashlib.sha256(file.read_bytes()).hexdigest()
    test=Path(tmp)/'resume.test.cjs'
    test.write_text("""const test=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
test('resume-next',()=>{
 const out=execFileSync(process.execPath,[process.env.CF_CLI,'resume','--root',process.env.CF_PROJECT],{encoding:'utf8'});
 assert(out.includes('Vérifier les dépendances avant de poursuivre le travail'));
 assert(out.includes('Reprise de ContextForge'));
});
""",encoding='utf8')
    contract=Path(tmp)/'mission.json'
    contract.write_text(json.dumps(dict(version=1,profile=sha(profile),requirements=[
        dict(id='CF-RESUME',decision='docs/decisions/adr-006-mission.md',
            sources=['apps/cli/src/memory.ts','packages/core/src/project-memory.ts'],
            test=test.name,sha256=sha(test),count=1,cases=['resume-next'])])))
    real=subprocess.run(prefix+['integrate',*args,'--profile',str(profile),'--doctor',str(doctor),
                         '--contract',str(contract),'--pin',sha(contract)],capture_output=True,encoding='utf8',timeout=240)
    result=json.loads(real.stdout)
    assert result['decision']=='pass' and result['testsVerified'] and real.returncode==0,result
    (evidence/'22-real-contract.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    print('PASS - linked requirement CF-RESUME on real checkout')
    doc=root/'AGENTS.md'
    previous=doc.read_bytes()
    doc.write_bytes(previous+b'\n')
    check('03-ancienne-preuve','stale',14,'--expect',proof)
    assert check('04-changement','review',11)['changedPaths']==['AGENTS.md']
    doc.write_bytes(previous)
    injected=root/'packages/core/src/injected.ts'
    injected.write_text("import 'vscode';\n")
    blocked=check('05-import-interdit','blocked',10,'--expect',proof)
    assert blocked['stale'] and any(f['code']=='ARCH_IMPORT_FORBIDDEN' and f['file']=='packages/core/src/injected.ts' and f['line']==1 for f in blocked['findings'])
    save()
    assert check('06-bilan-trompeur','blocked',10)['changed']==0
    injected.unlink()
    save()
    check('07-correction','pass',0)
    adr=root/'docs/decisions/adr-005-verified-resume.md'
    initial=adr.read_bytes()
    adr.write_bytes(initial+b'\n')
    save()
    check('08-decision-alteree','unverified',14)
    adr.write_bytes(initial)
    rules=root/'architecture/contextforge.yaml'
    rules.write_bytes(rules.read_bytes()+b'\n')
    check('09-regles-alterees','unverified',14)
    print('PASS - ten cross-process handoff scenarios on ContextForge')
