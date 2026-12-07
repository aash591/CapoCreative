import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { renderSite } from '../admin/server/content.mjs';
import { createPublicationSource } from '../admin/server/publication-source.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const siteRoot = path.join(root, 'capocreative');
const adminRoot = path.join(root, 'admin');
const content = JSON.parse(await readFile(path.join(siteRoot, 'content/site.json'), 'utf8'));
const template = await readFile(path.join(siteRoot, 'templates/home.html'), 'utf8');
const html = renderSite(template, content);
await writeFile(path.join(siteRoot, 'index.html'), html);
const output = path.join(root, 'dist');
if (path.dirname(output) !== path.resolve(root)) throw new Error('Build output must stay in the project directory.');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const name of ['assets', 'content', 'templates']) {
  await cp(path.join(siteRoot, name), path.join(output, name), { recursive: true });
}
await cp(path.join(adminRoot,'public'), path.join(output,'admin'), {recursive:true});
for (const name of ['index.html', 'styles.css', 'responsive.css', 'favicon.ico']) {
  await cp(path.join(siteRoot, name), path.join(output, name));
}
for (const name of ['_headers','_routes.json']) {
  await cp(path.join(adminRoot,'cloudflare',name),path.join(output,name));
}
await cp(path.join(adminRoot, 'server/content.mjs'), path.join(output, 'admin/content.mjs'));
// These three dependency-free modules are combined into the Pages Worker.
// Keep their source files inside admin/ rather than exposing server files as assets.
const modules = [
  await readFile(path.join(adminRoot,'server/content.mjs'),'utf8'),
  (await readFile(path.join(adminRoot,'server/publish.mjs'),'utf8')).replace(/^import[^\n]+\n/gm,''),
  (await readFile(path.join(adminRoot,'server/admin-api.mjs'),'utf8')).replace(/^import[^\n]+\n/gm,''),
  (await readFile(path.join(adminRoot,'cloudflare/worker.mjs'),'utf8')).replace(/^import[^\n]+\n/gm,''),
];
if (modules.some(source => /^import\s/m.test(source))) throw new Error('Worker modules need bundling for new imports.');
await writeFile(path.join(output,'_worker.js'),modules.join('\n\n'));
const publication = createPublicationSource(root);
const manifest = await publication.manifest();
for (const file of manifest) {
  const destination = path.join(output,'_capo/blobs',file.sha);
  await mkdir(path.dirname(destination),{recursive:true});
  await writeFile(destination,await publication.file(file.path));
}
await writeFile(path.join(output,'_capo/manifest.json'),JSON.stringify(manifest));
console.log('Built static public site and admin dashboard into dist/.');
