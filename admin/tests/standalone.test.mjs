import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, access, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('the admin builds in its own project without the public website or workspace tooling',async()=>{
  const original=fileURLToPath(new URL('../',import.meta.url));
  const temporary=await mkdtemp(path.join(tmpdir(),'capo-independent-'));
  const project=path.join(temporary,'independent-cms');
  try{
    await cp(original,project,{recursive:true,filter:source=>{
      const parts=path.relative(original,source).split(path.sep);
      return !parts.some(part=>['dist','node_modules','.git'].includes(part)||part.startsWith('.env')&&part!=='.env.example');
    }});
    await assert.rejects(access(path.join(temporary,'capocreative')));
    await promisify(execFile)(process.execPath,['scripts/build.mjs','--admin'],{cwd:project});
    assert.match(await readFile(path.join(project,'dist/index.html'),'utf8'),/Website studio/);
    assert.match(await readFile(path.join(project,'dist/_worker.js'),'utf8'),/publish\/plan/);
    await assert.rejects(access(path.join(temporary,'capocreative')));
    await promisify(execFile)(process.execPath,['scripts/build.mjs','--site'],{cwd:project});
    const website=path.join(temporary,'capocreative');
    assert.match(await readFile(path.join(website,'index.html'),'utf8'),/Capo/);
    for(const name of ['admin','_worker.js','package.json','templates'])await assert.rejects(access(path.join(website,name)));
  }finally{
    if(path.dirname(temporary)!==path.resolve(tmpdir())||!path.basename(temporary).startsWith('capo-independent-'))throw new Error('Unsafe temporary test directory.');
    await rm(temporary,{recursive:true,force:true});
  }
});
