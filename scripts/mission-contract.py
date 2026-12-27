"""Offline regression tests for watch, traceability, integration and two independent sessions."""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import tempfile

cli, doctor, evidence = map(lambda s: Path(s).resolve(), sys.argv[1:])
evidence.mkdir(exist_ok=True,parents=True)
def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()

with tempfile.TemporaryDirectory() as tmp:
    baseline=Path(tmp)
    root=baseline/'Projet test'
    root.mkdir()
    def git(*args):
        return subprocess.check_output(['git','-C',str(root),'-c','core.autocrlf=false','-c','user.name=Test',
            '-c','user.email=test@example.invalid','-c','commit.gpgsign=false',*args],encoding='utf8').strip()
    git('init','-q')
    (root/'.gitignore').write_text('.contextforge/\n',encoding='utf8')
    (root/'src').mkdir()
    doc=root/'spec.md'
    doc.write_text('Reste = frais moins paiement',encoding='utf8')
    src=root/'src/caisse.cjs'
    good=b'module.exports=(a,b)=>a-b;\n'
    src.write_bytes(good)
    rules=root/'rules.yaml'
    rules.write_text('version: 1\nrequire_coverage: true\nrecursive_patterns: true\ntypescript_ast: true\ndynamic_imports: true\ncoverage_scope: ["src/**"]\ngroups:\n  core:\n    paths: ["src/**"]\nrules:\n  core:\n    deny_imports: ["vscode"]\n',encoding='utf8')
    git('add','.')
    git('commit','-qm','Reference')
    profile=baseline/'profile.json'
    profile.write_text(json.dumps(dict(version=1,base=git('rev-parse','HEAD'),policy='rules.yaml',sha256=digest(rules),decisions={'spec.md':digest(doc)})))
    test=baseline/'solde.test.cjs'
    test.write_text("""const {test}=require('node:test');
const assert=require('node:assert/strict');
const fn=require(require('node:path').join(process.env.CF_PROJECT,'src/caisse.cjs'));
test('acompte',()=>assert.equal(fn(50,20),30));
test('solde',()=>assert.equal(fn(50,50),0));
""",encoding='utf8')
    plan=baseline/'contract.json'
    plan.write_text(json.dumps(dict(version=1,profile=digest(profile),requirements=[dict(
         id='FIN-01',decision='spec.md',sources=['src/caisse.cjs'],test=test.name,sha256=digest(test),count=2,cases=["acompte","solde"])])))
    cli_args=['--root',str(root)]
    options=[*cli_args,'--doctor',str(doctor),'--profile',str(profile)]
    def save():
        subprocess.run(['node',str(cli),'save',*cli_args,'--task','Solde','--done','Calcul','--next','Revoir la caisse'],check=True)
    def invoke(action,*extra):
        return ['node',str(cli),action,*options,'--contract',str(plan),'--pin',digest(plan),*extra]
    def check(label,action,status,code,*extra):
        p=subprocess.run(invoke(action,*extra),encoding='utf8',capture_output=True,timeout=240)
        print(label,p.returncode,p.stdout[:180],flush=True)
        r=json.loads(p.stdout)
        assert r['schema']=='contextforge.mission.v1' and r['decision']==status and r['exit']==p.returncode==code,r
        (evidence/(label+'.json')).write_text(json.dumps(r,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
        return r
    save()
    initial=check('10-integration','integrate','pass',0)
    assert initial['passedTests']==2 and initial['testsVerified']
    ids=['--sender','SessionA','--recipient','SessionB']
    receipt=check('11-handoff','handoff','pass',0,*ids)['receipt']
    check('12-accept','accept','pass',0,*ids,'--expect',receipt)
    check('13-recipient','accept','stale',14,*ids[:-1],'SessionC','--expect',receipt)
    src.write_bytes(good.replace(b'a-b',b'a+b'))
    check('14-stale','accept','stale',14,*ids,'--expect',receipt)
    check('15-regression','verify','regression',13)
    git('add','src/caisse.cjs')
    src.write_bytes(good)
    check('16-index','integrate','index_mismatch',14)
    git('add','src/caisse.cjs')
    src.rename(root/'src/autre.cjs')
    check('17-missing','verify','missing',12)
    (root/'src/autre.cjs').rename(src)
    original=test.read_bytes()
    test.write_bytes(original+b'\n')
    check('18-test-change','verify','unverified',14)
    test.write_bytes(original)
    plan_bytes=plan.read_bytes()
    plan.write_bytes(plan_bytes.replace(b'"solde"',b'"test-absent"'))
    check('19-wrong-name','verify','regression',13)
    plan.write_bytes(plan_bytes)
    proc=subprocess.Popen(['node',str(cli),'watch',*options,'--cycles','2','--interval','2'],stdout=subprocess.PIPE,encoding='utf8')
    first=json.loads(proc.stdout.readline())
    assert first['decision']=='pass',first
    src.write_bytes(good+b'require("vscode");\n')
    second=json.loads(proc.stdout.readline())
    assert second['decision']=='blocked' and proc.wait(timeout=180)==10,second
    (evidence/'20-watch.json').write_text(json.dumps([first,second],indent=2),encoding='utf8')
    src.write_bytes(good)
    check('21-recovery','integrate','pass',0)
    print('PASS - 12 mission scenarios')
