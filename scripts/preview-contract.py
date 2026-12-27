"""Offline acceptance against the built Core, packing strategy and CLI."""
import json
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]

def run(*args):
    subprocess.run(['node', *args], cwd=root, check=True, timeout=60)

with tempfile.TemporaryDirectory(prefix='contextforge-') as tmp:
    folder = Path(tmp)
    for n, size in enumerate([3200, 3000, 500, 300]):
        (folder/f'{n}.ts').write_text(f'// witness-{n} ' + 'z'*(size*4-13), encoding='utf8')
    (folder/'big.ts').write_text('z'*17000, encoding='utf8')
    decisions=folder/'docs'/'decisions'
    decisions.mkdir(parents=True)
    (decisions/'adr-003.md').write_text('Approved example', encoding='utf8')
    run('apps/cli/dist/index.js','generate','-r',tmp,'-o','Budget témoin','-p','ai-general','-t','4000')
    manifests = list(folder.rglob('manifest.json'))
    assert len(manifests) == 1, manifests
    manifest = json.loads(manifests[0].read_text(encoding='utf8'))
    assert len(manifest['snapshotSha256']) == 64
    assert len(manifest['volumes']) == 2, manifest['volumes']
    assert len(manifest['includedFiles']) == 5
    assert manifest['oversizedFiles'] == ['big.ts']
    assert 'docs/decisions/adr-003.md' in (manifests[0].parent/'README.md').read_text(encoding='utf8')
    assert [v['index'] for v in manifest['volumes']] == [1,2]
    combined = ''
    for v in manifest['volumes']:
        text = (manifests[0].parent/v['outputFileName']).read_text(encoding='utf8')
        assert len(text) <= 16000 and v['estimatedTokens'] <= 4000
        combined += text
    for n in range(4):
        assert combined.count(f'witness-{n} ') == 1
    run('--input-type=module','-e',r"""
import assert from 'node:assert/strict';
import {NodeFileDiscoveryAdapter} from './packages/scanner/dist/index.js';
const selected=await new NodeFileDiscoveryAdapter().discover(process.argv[1],['0.ts','0.ts']);
assert.deepEqual(selected.map(f=>f.relativePath),['0.ts']);
""", tmp)
    print('CLI: 5 files including ADR, 2 bounded volumes, oversized file reported')

run('--input-type=module','-e',r"""
import assert from 'node:assert/strict';
import {PrepareContextPackPreview,GenerateContextPack} from './packages/core/dist/index.js';
import {PackingStrategy} from './packages/packer/dist/index.js';
import {SizingStrategy} from './packages/sizing/dist/index.js';
const file={relativePath:'x.ts',id:'1',sizeInBytes:4};
const input={projectRoot:'/demo',profile:'ai-general',objective:'test',selectedPaths:['.'],tokenLimit:4000};
let content='abcd', clean=true, writes=0, valid=true, rolledBack=false;
const reader={read:async()=>({content})};
const progress={report(){}}, cancel={throwIfCancelled(){}};
const preview=new PrepareContextPackPreview({load:()=>({config:{}})},{resolve:id=>({id})},
  {discover:()=>[file]},reader,{scan(){if(!clean)throw Error('scan');return []}},
  new SizingStrategy(),new PackingStrategy(),progress,cancel);
const pre=await preview.execute(input);
const writer={writeTemporary(d){writes++;assert.equal(d.contents.get('x.ts'),'abcd');return 'tmp'},
  validateTemporary:()=>valid?[]:['missing'],commit(){},async rollback(){rolledBack=true}};
const gen=new GenerateContextPack(writer,reader,progress,cancel,{now:()=>new Date()},
  {generatePackId:()=>'demo'},{set(){}});
const request={...input,previewId:pre.previewId,requestFingerprint:pre.requestFingerprint};
content='efgh';
await assert.rejects(gen.execute(request,pre),/Contenu modifié/);
content='abcd';
await assert.rejects(gen.execute({...request,tokenLimit:8000},pre),/Contenu modifié/);
await assert.rejects(gen.execute(request,{...pre,plannedVolumes:[]}),/absents/);
assert.equal(writes,0);
await gen.execute(request,pre);
assert.equal(writes,1);
valid=false;
await assert.rejects(gen.execute(request,pre),/Validation temporaire/);
assert.equal(rolledBack,true);
clean=false;
await assert.rejects(preview.execute(input),/incomplète/);
console.log('Core: freshness, budget binding, coverage, contents, rollback and failed scan OK');
""")
