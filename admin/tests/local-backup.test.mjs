import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { backupChangedOutput, backupEditedPreview } from '../server/local-backup.mjs';

test('exports preserve edited and additional files without copying unchanged assets',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'capo-backup-'));
  try {
    const site=path.join(root,'site'),backups=path.join(root,'backups');
    await mkdir(path.join(site,'assets'),{recursive:true});
    await writeFile(path.join(site,'styles.css'),'custom WhatsApp style');
    await writeFile(path.join(site,'assets/new-logo.png'),Buffer.from([1,2,3]));
    await writeFile(path.join(site,'assets/unchanged.svg'),'same');
    const saved=await backupChangedOutput(site,backups,name=>name==='styles.css'?'original':name==='assets/unchanged.svg'?'same':undefined);
    assert.equal(await readFile(path.join(saved,'styles.css'),'utf8'),'custom WhatsApp style');
    assert.deepEqual(await readFile(path.join(saved,'assets/new-logo.png')),Buffer.from([1,2,3]));
    await assert.rejects(access(path.join(saved,'assets/unchanged.svg')));
    assert.equal(await readFile(path.join(site,'styles.css'),'utf8'),'custom WhatsApp style');
  }finally{await rm(root,{recursive:true,force:true});}
});

test('preview updates back up manual HTML edits but skip normal generated drafts',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'capo-preview-backup-'));
  try {
    const site=path.join(root,'site'),backups=path.join(root,'backups');await mkdir(site);
    await writeFile(path.join(site,'site-content.json'),'{"title":"draft"}');
    await writeFile(path.join(site,'index.html'),'draft');
    const render=data=>data.title;
    assert.equal(await backupEditedPreview(site,backups,render),undefined);
    await assert.rejects(access(backups));
    await writeFile(path.join(site,'index.html'),'custom WhatsApp markup');
    const saved=await backupEditedPreview(site,backups,render);
    assert.equal(await readFile(path.join(saved,'index.html'),'utf8'),'custom WhatsApp markup');
    assert.equal(await readFile(path.join(saved,'site-content.json'),'utf8'),'{"title":"draft"}');
  }finally{await rm(root,{recursive:true,force:true});}
});
