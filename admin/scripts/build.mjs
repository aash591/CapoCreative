import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPublicationSource } from '../server/publication-source.mjs';
import { backupChangedOutput } from '../server/local-backup.mjs';

const adminRoot=fileURLToPath(new URL('../',import.meta.url));
const root=path.dirname(path.resolve(adminRoot));
const source=createPublicationSource(adminRoot);
const manifest=await source.manifest();
const mode=process.argv[2] || '--admin';
async function reset(directory,expected) {
  if(path.resolve(directory)!==path.resolve(expected) || !path.resolve(directory).startsWith(path.resolve(root)+path.sep)) throw new Error('Unsafe build output.');
  await rm(directory,{recursive:true,force:true});
  await mkdir(directory,{recursive:true});
}
async function write(directory,name,bytes) {
  const target=path.join(directory,name);
  await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);
}
if(['--site','--all'].includes(mode)) {
  const output=path.join(root,'capocreative');
  const files=new Set(manifest.map(file=>file.path));
  const backup=await backupChangedOutput(output,path.join(adminRoot,'.local-backups'),name=>files.has(name)?source.file(name):undefined);
  if(backup)console.log(`Saved replaced local files to ${backup}`);
  await reset(output,path.join(root,'capocreative'));
  for(const file of manifest) await write(output,file.path,await source.file(file.path));
  console.log('Exported static website only to capocreative/.');
}
if(['--admin','--all'].includes(mode)) {
  const output=path.join(adminRoot,'dist');await reset(output,path.join(adminRoot,'dist'));
  await cp(path.join(adminRoot,'public'),path.join(output,'admin'),{recursive:true});
  await cp(path.join(adminRoot,'public/index.html'),path.join(output,'index.html'));
  await cp(path.join(adminRoot,'server/content.mjs'),path.join(output,'admin/content.mjs'));
  for(const file of manifest) {
    const bytes=await source.file(file.path);
    await write(output,`_capo/blobs/${file.sha}`,bytes);
    if(!['index.html','site-content.json'].includes(file.path))await write(output,file.path,bytes);
  }
  await write(output,'_capo/manifest.json',JSON.stringify(manifest));
  await write(output,'_capo/editor/template.html',await readFile(path.join(adminRoot,'site/templates/home.html')));
  await write(output,'_capo/editor/content.json',await readFile(path.join(adminRoot,'site/content/site.json')));
  for(const name of ['_headers','_routes.json','.assetsignore'])await cp(path.join(adminRoot,'cloudflare',name),path.join(output,name));
  const modules=await Promise.all(['server/content.mjs','server/publish.mjs','server/sessions.mjs','server/admin-api.mjs','server/security.mjs','cloudflare/worker.mjs'].map(async file=>(await readFile(path.join(adminRoot,file),'utf8')).replace(/^import[^\n]+\n/gm,'')));
  if(modules.some(text=>/^import\s/m.test(text)))throw new Error('Worker modules need bundling for new imports.');
  await write(output,'_worker.js',modules.join('\n\n'));
  console.log('Built separate dynamic admin into admin/dist/.');
}
if(!['--site','--admin','--all'].includes(mode))throw new Error('Use --site, --admin, or --all.');
