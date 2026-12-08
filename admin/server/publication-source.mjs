import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { gitBlobSHA } from './publish.mjs';
import { renderSite, renderSEOFiles } from './content.mjs';

const rootFiles = ['index.html', 'styles.css', 'responsive.css', 'favicon.ico', 'site-content.json','robots.txt','sitemap.xml'];
const extensions = new Set(['.svg','.png','.jpg','.jpeg','.webp','.gif','.ico','.woff','.woff2','.json','.webmanifest','.css','.js']);
export function createPublicationSource(adminRoot) {
  const siteRoot = path.join(adminRoot, 'site');
  function allowed(name) {
    return rootFiles.includes(name) || name.startsWith('assets/') &&
      !name.split('/').some(part => part.startsWith('.') || ['node_modules','dist','admin'].includes(part)) && extensions.has(path.extname(name).toLowerCase());
  }
  const file = async name => {
    if (!allowed(name)) throw new Error('This file is excluded from static publication.');
    if(name==='robots.txt'||name==='sitemap.xml')return new TextEncoder().encode(renderSEOFiles(JSON.parse(await readFile(path.join(siteRoot,'content/site.json'),'utf8')))[name]);
    if (name === 'index.html' || name === 'site-content.json') {
      const data = JSON.parse(await readFile(path.join(siteRoot,'content/site.json'),'utf8'));
      const text = name === 'site-content.json' ? JSON.stringify(data,null,2)+'\n'
        : renderSite(await readFile(path.join(siteRoot,'templates/home.html'),'utf8'),data);
      return new TextEncoder().encode(text);
    }
    const absolute = await realpath(path.join(siteRoot,name));
    if (path.relative(siteRoot,absolute).startsWith('..') || path.isAbsolute(path.relative(siteRoot,absolute))) throw new Error('Static files must remain inside the site assets directory.');
    return new Uint8Array(await readFile(absolute));
  };
  const manifest = async () => {
    const names = [...rootFiles];
    async function walk(folder) {
      for (const entry of await readdir(path.join(siteRoot,folder),{withFileTypes:true})) {
        if (entry.name.startsWith('.')) continue;
        const name = `${folder}/${entry.name}`;
        if (entry.isDirectory()) await walk(name);
        else if (entry.isFile() && allowed(name)) names.push(name);
      }
    }
    await walk('assets');
    const result = [];
    for (const name of names.sort()) {
      const bytes = await file(name);
      if (bytes.length > 25*1024*1024) throw new Error(`File exceeds the hosting limit: ${name}`);
      result.push({path:name,size:bytes.length,sha:await gitBlobSHA(bytes),source:'bundle'});
    }
    return result;
  };
  return {manifest,file};
}
