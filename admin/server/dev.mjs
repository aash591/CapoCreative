import http from 'node:http';
import { watch } from 'node:fs';
import { readFile, realpath, stat, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleAdmin } from './admin-api.mjs';
import { createPublicationSource } from './publication-source.mjs';
import { renderSite, renderSEOFiles } from './content.mjs';
import { backupEditedPreview } from './local-backup.mjs';
import { adminSecurityHeaders } from './security.mjs';

const adminProjectRoot=await realpath(fileURLToPath(new URL('../',import.meta.url)));
const root=path.dirname(adminProjectRoot);
const siteRoot=path.join(root,'capocreative');
const editorRoot=path.join(adminProjectRoot,'site');
const adminRoot=path.join(adminProjectRoot,'public');
const publication=createPublicationSource(adminProjectRoot);
try{process.loadEnvFile(path.join(adminProjectRoot,'.env'));}catch(error){if(error.code!=='ENOENT')throw error;}
const sitePort=Number(process.env.SITE_PORT||process.env.PORT||3000);
const adminPort=Number(process.env.ADMIN_PORT||3001);
await mkdir(siteRoot,{recursive:true});
try{await stat(path.join(siteRoot,'index.html'));}catch(error){
  if(error.code!=='ENOENT')throw error;
  for(const file of await publication.manifest()){
    const target=path.join(siteRoot,file.path);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,await publication.file(file.path));
  }
}
const clients=new Set();
const types={'.xml':'application/xml; charset=utf-8','.txt':'text/plain; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'};
const reloadScript=`<script>new EventSource('/__live_reload').addEventListener('reload',()=>location.reload());</script>`;
const inside=(base,file)=>{const relative=path.relative(base,file);return relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);};
const asset=file=>readFile(path.join(editorRoot,file.slice(1)),'utf8');
let localPreviewQueue=Promise.resolve();
const preserveEditedPreview=async()=>{
  const backup=await backupEditedPreview(siteRoot,path.join(adminProjectRoot,'.local-backups'),async data=>renderSite(await asset('/templates/home.html'),data));
  if(backup)console.log(`Saved edited preview to ${backup}`);
};
const updateLocalPreview=(data,html)=>{
  localPreviewQueue=localPreviewQueue.catch(()=>{}).then(async()=>{
    await preserveEditedPreview();
    await writeFile(path.join(siteRoot,'.preview-index.tmp'),html);
    await rename(path.join(siteRoot,'.preview-index.tmp'),path.join(siteRoot,'index.html'));
    await writeFile(path.join(siteRoot,'site-content.json'),JSON.stringify(data,null,2)+'\n');
    for(const [name,content] of Object.entries(renderSEOFiles(data)))await writeFile(path.join(siteRoot,name),content);
  });
  return localPreviewQueue;
};
function createServer(isAdmin){return http.createServer(async(req,res)=>{
  if(isAdmin)for(const [name,value] of Object.entries(adminSecurityHeaders))res.setHeader(name,value);
  try{
    const host=req.headers.host||'';
    if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)){res.writeHead(403).end('Local preview only');return;}
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(pathname.startsWith('/api/admin/')){
      if(!isAdmin){res.writeHead(404).end('Not found');return;}
      const chunks=[];let length=0;
      if(!['GET','HEAD'].includes(req.method))for await(const chunk of req){
        length+=chunk.length;if(length>28*1024*1024){res.writeHead(413,{'Content-Type':'application/json'}).end(JSON.stringify({error:'Upload is too large.'}));return;}chunks.push(chunk);
      }
      const body=chunks.length?Buffer.concat(chunks):undefined;
      const request=new Request(`http://${host}${req.url}`,{method:req.method,headers:req.headers,...(body?{body}:{})});
      const response=await handleAdmin(request,process.env,{local:true,asset,sourceManifest:publication.manifest,sourceFile:publication.file,
        workspaceBrandImport:async()=>{
          try{return JSON.parse(await readFile(path.join(editorRoot,'workedwith-import.json'),'utf8'));}
          catch(error){if(error.code==='ENOENT')return null;throw error;}
        },
        onLocalPreview:updateLocalPreview,
        onUpload:async(name,bytes)=>{
          if(!/^assets\/uploads\/[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(name))return;
          for(const base of [editorRoot,siteRoot]){const target=path.join(base,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);}
        },
        onPublished:async data=>{
          await localPreviewQueue;
          await preserveEditedPreview();
          const json=JSON.stringify(data,null,2)+'\n';
          await writeFile(path.join(editorRoot,'content/site.json'),json);
          await writeFile(path.join(siteRoot,'site-content.json'),json);
          await writeFile(path.join(siteRoot,'index.html'),renderSite(await asset('/templates/home.html'),data));
          for(const [name,content] of Object.entries(renderSEOFiles(data)))await writeFile(path.join(siteRoot,name),content);
        },
      });
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'}).end('Method not allowed');return;}
    if(pathname.startsWith('/_capo')){res.writeHead(404).end('Not found');return;}
    if(!isAdmin&&pathname==='/__live_reload'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'keep-alive'});res.write(': connected\n\n');clients.add(res);req.on('close',()=>clients.delete(res));return;
    }
    if(pathname.split(/[\\/]/).some(part=>part.startsWith('.')||part==='node_modules')){res.writeHead(403).end('Forbidden');return;}
    let base=isAdmin?editorRoot:siteRoot,file;
    if(isAdmin&&['/','/index.html','/admin','/admin/'].includes(pathname)){base=adminRoot;file=path.join(base,'index.html');}
    else if(isAdmin&&pathname==='/admin/content.mjs'){base=path.join(adminProjectRoot,'server');file=path.join(base,'content.mjs');}
    else if(isAdmin&&pathname.startsWith('/admin/')){base=adminRoot;file=path.resolve(base,'.'+pathname.slice('/admin'.length));}
    else{
      if(isAdmin&&!/^\/(assets\/|styles\.css$|responsive\.css$|favicon\.ico$)/.test(pathname)){res.writeHead(404).end('Not found');return;}
      file=path.resolve(base,'.'+pathname);
    }
    if(!inside(base,file)){res.writeHead(403).end('Forbidden');return;}
    if((await stat(file)).isDirectory())file=path.join(file,'index.html');
    file=await realpath(file);if(!inside(base,file)){res.writeHead(403).end('Forbidden');return;}
    let content=await readFile(file);const extension=path.extname(file).toLowerCase();
    if(!isAdmin&&extension==='.html')content=Buffer.from(content.toString().replace('</body>',reloadScript+'</body>'));
    res.writeHead(200,{'Content-Type':types[extension]||'application/octet-stream','Cache-Control':'no-store','Content-Length':content.length,'X-Content-Type-Options':'nosniff',...(pathname.startsWith('/assets/')?{'Access-Control-Allow-Origin':'*'}:{})});res.end(req.method==='HEAD'?undefined:content);
  }catch(error){res.writeHead(error instanceof URIError?400:['ENOENT','ENOTDIR'].includes(error.code)?404:500).end('Request could not be served');}
});}
const website=createServer(false),admin=createServer(true);
let reloadTimer;
const reload=(_event,filename)=>{
  if(!filename||filename.split(/[\\/]/).some(part=>part.startsWith('.')||['dist','node_modules'].includes(part)))return;
  clearTimeout(reloadTimer);reloadTimer=setTimeout(()=>{for(const client of clients)client.write('event: reload\ndata: changed\n\n');},150);
};
const watchers=[watch(adminProjectRoot,{recursive:true},reload),watch(siteRoot,{recursive:true},reload)];
const heartbeat=setInterval(()=>{for(const client of clients)client.write(': heartbeat\n\n');},20000);
function stop(){for(const watcher of watchers)watcher.close();clearInterval(heartbeat);clearTimeout(reloadTimer);for(const client of clients)client.end();website.close();admin.close();}
for(const server of [website,admin])server.on('error',error=>{console.error(error.code==='EADDRINUSE'?'A preview port is already in use. Set SITE_PORT or ADMIN_PORT.':error.message);stop();process.exitCode=1;});
website.listen(sitePort,'127.0.0.1',()=>console.log(`Static website: http://localhost:${sitePort}`));
admin.listen(adminPort,'127.0.0.1',()=>console.log(`Dynamic admin: http://localhost:${adminPort}\nPress Ctrl+C to stop both servers.`));
process.on('SIGINT',stop);process.on('SIGTERM',stop);
