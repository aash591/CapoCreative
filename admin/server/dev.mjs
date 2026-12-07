import http from 'node:http';
import { watch } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleAdmin } from './admin-api.mjs';
import { createPublicationSource } from './publication-source.mjs';

const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
const siteRoot = path.join(root, 'capocreative');
const adminRoot = path.join(root, 'admin/public');
const publicationSource = createPublicationSource(root);
try { process.loadEnvFile(path.join(root, 'admin/.env')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const port = Number(process.env.PORT || 3000);
const clients = new Set();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};
const reloadScript = `<script>
  const previewEvents = new EventSource('/__live_reload');
  previewEvents.addEventListener('reload', () => location.reload());
</script>`;

function insideRoot(file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
      res.writeHead(403).end('Local preview only'); return;
    }
    if (req.url.startsWith('/api/admin/')) {
      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = []; let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > 28 * 1024 * 1024) {
            res.writeHead(413, { 'Content-Type':'application/json' }).end(JSON.stringify({error:'Upload is too large.'}));return;
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }
      const request = new Request(`http://${host}${req.url}`, {method:req.method,headers:req.headers,...(body?{body}:{})});
      const response = await handleAdmin(request,process.env,{local:true,asset:file=>readFile(path.join(siteRoot,file.slice(1)),'utf8'),
        sourceManifest:publicationSource.manifest,sourceFile:publicationSource.file});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.startsWith('/_capo')) { res.writeHead(404).end('Not found');return; }
    if (pathname === '/__live_reload' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    const segments = pathname.split(/[\\/]/);
    if (segments.some(segment => segment.startsWith('.') || segment === 'node_modules')) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    let file;
    if (pathname === '/admin/content.mjs') file = path.join(root, 'admin/server/content.mjs');
    else if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      file = path.resolve(adminRoot, `.${pathname.slice('/admin'.length) || '/'}`);
      if (path.relative(adminRoot,file).startsWith('..')) { res.writeHead(403).end('Forbidden');return; }
    } else {
      file = path.resolve(siteRoot, `.${pathname}`);
      if (path.relative(siteRoot,file).startsWith('..')) { res.writeHead(403).end('Forbidden');return; }
    }
    if (!insideRoot(file)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    file = await realpath(file);
    if (!insideRoot(file)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const extension = path.extname(file).toLowerCase();
    let content = await readFile(file);
    if (extension === '.html' && !pathname.startsWith('/admin')) {
      const html = content.toString('utf8');
      content = Buffer.from(html.includes('</body>')
        ? html.replace('</body>', `${reloadScript}</body>`)
        : html + reloadScript);
    }
    res.writeHead(200, {
      'Content-Type': types[extension] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Content-Length': content.length,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    const status = error instanceof URIError ? 400
      : ['ENOENT', 'ENOTDIR'].includes(error.code) ? 404 : 500;
    res.writeHead(status).end(http.STATUS_CODES[status]);
  }
});

let reloadTimer;
const watcher = watch(root, { recursive: true }, (_event, filename) => {
  if (!filename || filename.split(/[\\/]/).some(part => part.startsWith('.') || ['node_modules','dist'].includes(part))) return;
  if (!/\.(html|css|js|mjs|json|svg|png|jpe?g|webp|gif|woff2?|ico)$/i.test(filename)) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    for (const client of clients) client.write('event: reload\ndata: changed\n\n');
    console.log(`Reloading: ${filename}`);
  }, 150);
});
const heartbeat = setInterval(() => {
  for (const client of clients) client.write(': heartbeat\n\n');
}, 20000);

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is busy. Choose another port: $env:PORT=3001; npm run dev`
    : error.message);
  watcher.close();
  clearInterval(heartbeat);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`\nLocal preview: http://localhost:${server.address().port}\nLive reload enabled. Save a file to refresh the browser.\nPress Ctrl+C to stop.\n`);
});

function stop() {
  watcher.close();
  clearInterval(heartbeat);
  clearTimeout(reloadTimer);
  for (const client of clients) client.end();
  server.close();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
