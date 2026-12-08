import { readdir, readFile, mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import path from 'node:path';

// Keep recovery files outside the public website and publication manifest.
export async function backupChangedOutput(siteRoot, backupRoot, expectedFile) {
  let destination;
  async function walk(folder='') {
    let entries;
    try { entries=await readdir(path.join(siteRoot,folder),{withFileTypes:true}); }
    catch(error) { if(error.code==='ENOENT')return;throw error; }
    for(const entry of entries) {
      if(entry.name.startsWith('.'))continue;
      const relative=path.join(folder,entry.name);
      if(entry.isDirectory()) { await walk(relative);continue; }
      if(!entry.isFile())continue;
      const current=await readFile(path.join(siteRoot,relative));
      const expected=await expectedFile(relative.split(path.sep).join('/'));
      if(expected!==undefined && current.equals(Buffer.from(expected)))continue;
      if(!destination) {
        await mkdir(backupRoot,{recursive:true});
        destination=await mkdtemp(path.join(backupRoot,new Date().toISOString().replace(/[:.]/g,'-')+'-'));
      }
      const target=path.join(destination,relative);
      await mkdir(path.dirname(target),{recursive:true});await writeFile(target,current);
    }
  }
  await walk();
  return destination;
}

export async function backupEditedPreview(siteRoot, backupRoot, renderPrevious) {
  let html,data;
  try {
    html=await readFile(path.join(siteRoot,'index.html'),'utf8');
    data=await readFile(path.join(siteRoot,'site-content.json'),'utf8');
    if(html===await renderPrevious(JSON.parse(data)))return;
  } catch(error) {
    if(error.code==='ENOENT')return;
    if(!(error instanceof SyntaxError))throw error;
  }
  await mkdir(backupRoot,{recursive:true});
  const destination=await mkdtemp(path.join(backupRoot,'preview-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'));
  if(html!==undefined)await writeFile(path.join(destination,'index.html'),html);
  if(data!==undefined)await writeFile(path.join(destination,'site-content.json'),data);
  return destination;
}
