import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { gitBlobSHA } from './publish.mjs';

const folders = ['capocreative', 'admin/public', 'admin/server', 'admin/cloudflare', 'admin/tests', 'scripts'];
const rootFiles = ['package.json', 'README.md', '.gitignore', 'admin/.env.example'];
const allowedExtensions = new Set(['.html','.css','.js','.mjs','.json','.svg','.png','.jpg','.jpeg','.webp','.gif','.ico','.woff','.woff2','.txt','.md','.webmanifest']);
export function createPublicationSource(root) {
  function allowed(file) {
    return rootFiles.includes(file) || file === 'admin/cloudflare/_headers' || folders.some(folder => file.startsWith(folder+'/')) &&
      !file.split('/').some(part => part.startsWith('.') || ['node_modules','dist'].includes(part)) && allowedExtensions.has(path.extname(file).toLowerCase());
  }
  const file = async name => {
    if (!allowed(name)) throw new Error('This file is excluded from publication.');
    if (name === 'admin/.env.example') return new TextEncoder().encode('# Copy to admin/.env. Never commit real credentials.\nGITHUB_OWNER=\nGITHUB_REPO=\nGITHUB_BRANCH=main\nGITHUB_TOKEN=\nADMIN_PASSWORD=\nADMIN_SESSION_SECRET=\n');
    const absolute = await realpath(path.join(root, name));
    if (path.relative(root, absolute).startsWith('..') || path.isAbsolute(path.relative(root, absolute))) throw new Error('Source files must remain inside the project.');
    return new Uint8Array(await readFile(absolute));
  };
  const manifest = async () => {
    const names = [...rootFiles];
    async function walk(folder) {
      for (const entry of await readdir(path.join(root,folder),{withFileTypes:true})) {
        if (entry.name.startsWith('.') || ['node_modules','dist'].includes(entry.name)) continue;
        const name = `${folder}/${entry.name}`;
        if (entry.isDirectory()) await walk(name);
        else if (entry.isFile() && allowed(name)) names.push(name);
      }
    }
    for (const folder of folders) await walk(folder);
    const result = [];
    for (const name of names.sort()) {
      const bytes = await file(name);
      if (bytes.length > 25 * 1024 * 1024) throw new Error(`File exceeds the hosting limit: ${name}`);
      result.push({path:name,sha:await gitBlobSHA(bytes),size:bytes.length,source:'bundle'});
    }
    return result;
  };
  return { manifest, file };
}
