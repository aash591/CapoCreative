import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { publishAction, gitBlobSHA } from '../server/publish.mjs';
import { createPublicationSource } from '../server/publication-source.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const seed=JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
seed.brands=[];
const template=await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');
const source=createPublicationSource(root);
const sign=async value=>createHmac('sha256','test-publish-signature-key').update(value).digest('hex');
const verify=async(value,digest)=>await sign(value)===digest;
const initial='a'.repeat(40),published='b'.repeat(40);

function repository() {
  let head=null,tree=new Map(),nextTree,parents;
  const blobs=new Map(),calls=[];
  const github=async(route,method='GET',body)=>{
    calls.push({route,method,body});
    if(route==='')return {default_branch:'main',size:head?100:0};
    if(route.startsWith('/git/ref/')) {
      if(!head)throw Object.assign(new Error('Empty repository'),{githubStatus:409});
      return {object:{sha:head}};
    }
    if(route==='/contents/capocreative/.capo-initialized') {
      assert.equal(method,'PUT');assert.equal(head,null);head=initial;
      const bytes=Buffer.from(body.content,'base64'),sha=await gitBlobSHA(bytes);blobs.set(sha,bytes);tree.set('capocreative/.capo-initialized',sha);
      return {commit:{sha:head}};
    }
    if(route.startsWith('/contents/')) {
      if(!tree.has(route.slice('/contents/'.length).split('?')[0]))throw Object.assign(new Error('Missing content'),{githubStatus:404});
      return {content:'existing'};
    }
    if(route.startsWith('/git/commits/'))return {tree:{sha:'current-tree'}};
    if(route.startsWith('/git/trees/') && method==='GET')return {tree:[...tree].map(([path,sha])=>({path,sha,type:'blob'})),truncated:false};
    if(route==='/git/blobs') {
      const bytes=Uint8Array.from(Buffer.from(body.content,'base64'));
      const sha=await gitBlobSHA(bytes);blobs.set(sha,bytes);return {sha};
    }
    if(route==='/git/trees') {
      if(body.base_tree){assert.equal(body.base_tree,'current-tree');nextTree=new Map(tree);}
      else nextTree=new Map();
      for(const entry of body.tree){
        if(entry.sha===null){nextTree.delete(entry.path);continue;}
        if(!blobs.has(entry.sha)&&tree.get(entry.path)!==entry.sha)throw new Error('Missing blob: '+entry.path);
        nextTree.set(entry.path,entry.sha);
      }
      return {sha:'next-tree'};
    }
    if(route==='/git/commits'){parents=body.parents;return {sha:published};}
    if(route.startsWith('/git/refs/')){
      assert.equal(method,'PATCH');assert.equal(body.force,false);assert.deepEqual(parents,[head]);
      head=body.sha;tree=nextTree;return {object:{sha:head}};
    }
    throw new Error(`Unexpected request ${method} ${route}`);
  };
  return {github,calls,blobs,get head(){return head},get tree(){return tree},moveHead(){head='c'.repeat(40)},
    async put(name,bytes){head=initial;const sha=await gitBlobSHA(bytes);blobs.set(sha,bytes);tree.set(name,sha);}};
}
const options=repo=>({github:repo.github,sourceManifest:source.manifest,sourceFile:source.file,
  asset:async path=>path.includes('site.json')?JSON.stringify(seed):template,sign,verify,repository:'test/capo',branch:'main'});
async function uploadAll(plan,opts) {
  for(let i=0;i<plan.files.length;i+=3){
    const paths=plan.files.slice(i,i+3).map(file=>file.path);
    await publishAction('publish/upload',{token:plan.token,paths,uploads:plan.uploads},opts);
  }
}

test('full publication initializes an empty repo and exports a standalone static site',async()=>{
  const repo=repository(),opts=options(repo);
  const plan=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  assert.equal(plan.initialized,true);assert.ok(plan.files.length>40);
  for(const path of ['index.html','styles.css','responsive.css','favicon.ico','site-content.json','robots.txt','sitemap.xml','assets/brand/capo-newspaper-banner.png'])assert.ok(plan.files.some(file=>file.path===path),path);
  assert.ok(plan.files.every(file=>! /^(admin|scripts|templates|content|capocreative)\//.test(file.path)));
  assert.ok(!plan.files.some(file=>['package.json','_worker.js','_routes.json','.env'].includes(file.path)));
  await uploadAll(plan,opts);
  const result=await publishAction('publish/commit',{token:plan.token},opts);
  assert.equal(result.revision,published);assert.equal(repo.tree.size,plan.files.length);
  // The exported repository must work as static files with no build or backend.
  const temporary=await mkdtemp(path.join(tmpdir(),'capo-publish-'));
  try {
    for(const [name,sha] of repo.tree){
      const target=path.join(temporary,name.slice('capocreative/'.length));
      await mkdir(path.dirname(target),{recursive:true});await writeFile(target,repo.blobs.get(sha));
    }
    const html=await readFile(path.join(temporary,'index.html'),'utf8');
    assert.match(html,/Capo/);assert.ok(!html.includes('/api/admin'));
    for(const match of html.matchAll(/(?:src|href)="(assets\/[^"]+|[^"/]+\.css)"/g))await readFile(path.join(temporary,match[1]));
    for(const file of ['admin','package.json','_worker.js','templates'])await assert.rejects(readFile(path.join(temporary,file)));
  }finally{
    if(path.dirname(temporary)!==path.resolve(tmpdir()) || !path.basename(temporary).startsWith('capo-publish-'))throw new Error('Unsafe temporary build path.');
    await rm(temporary,{recursive:true,force:true});
  }
  const second=await publishAction('publish/plan',{data:seed,revision:published,fullSite:true},opts);
  assert.equal(second.files.length,0);assert.equal(second.skippedFiles,plan.totalFiles);
  const noOp=await publishAction('publish/commit',{token:second.token},opts);assert.equal(noOp.revision,published);
  await assert.rejects(publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts),/repository changed/);
});
test('content-only publication regenerates SEO files from the draft domain',async()=>{
  const repo=repository(),opts=options(repo);
  const initial=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  await uploadAll(initial,opts);await publishAction('publish/commit',{token:initial.token},opts);
  const data=structuredClone(seed);data.settings.siteUrl='https://updated.example/';
  const plan=await publishAction('publish/plan',{data,revision:published,fullSite:false},opts);
  assert.ok(plan.files.some(file=>file.path==='sitemap.xml'));
  await uploadAll(plan,opts);await publishAction('publish/commit',{token:plan.token},opts);
  const sitemap=new TextDecoder().decode(repo.blobs.get(repo.tree.get('capocreative/sitemap.xml')));
  assert.match(sitemap,/<loc>https:\/\/updated.example\/<\/loc>/);
  const robots=new TextDecoder().decode(repo.blobs.get(repo.tree.get('capocreative/robots.txt')));
  assert.match(robots,/https:\/\/updated.example\/sitemap.xml/);
});

test('publication source excludes credentials, generated output, and traversal paths',async()=>{
  const manifest=await source.manifest();
  assert.ok(!manifest.some(file=>file.path==='admin/.env'||file.path.startsWith('dist/')));
  for(const path of ['admin/.env','admin/server/admin-api.mjs','templates/home.html','../.env','assets/../../admin/.env','package.json','dist/index.html'])await assert.rejects(source.file(path));
});
test('signed plans reject tampering and files outside the manifest',async()=>{
  const repo=repository(),opts=options(repo);
  const plan=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  await assert.rejects(publishAction('publish/commit',{token:plan.token+'tampered'},opts),/Invalid publication plan/);
  await assert.rejects(publishAction('publish/upload',{token:plan.token,paths:['admin/.env']},opts),/not included/);
  await assert.rejects(publishAction('publish/upload',{token:plan.token,paths:plan.files.slice(0,4).map(file=>file.path)},opts),/three/);
});
test('uploads stop if a local source file changes after planning',async()=>{
  const repo=repository(),opts=options(repo);
  const plan=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  const path=plan.files.find(file=>file.path==='styles.css').path;
  opts.sourceFile=async()=>new TextEncoder().encode('changed');
  await assert.rejects(publishAction('publish/upload',{token:plan.token,paths:[path]},opts),/changed during publication/);
});
test('incomplete uploads and concurrent edits cannot change the live branch',async()=>{
  const repo=repository(),opts=options(repo);
  const plan=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  await assert.rejects(publishAction('publish/commit',{token:plan.token},opts),/Missing blob/);
  assert.equal(repo.head,initial);
  repo.moveHead();
  await assert.rejects(publishAction('publish/commit',{token:plan.token},opts),/branch changed/);
  assert.ok(!repo.calls.some(call=>call.route.startsWith('/git/refs/')));
});
test('a failed initial upload can be retried without reinitializing the repo',async()=>{
  const repo=repository(),opts=options(repo);
  await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  const retry=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  assert.equal(retry.initialized,false);
  assert.equal(repo.calls.filter(call=>call.route==='/contents/capocreative/.capo-initialized').length,1);
});

test('new dashboard images are published alongside the complete site',async()=>{
  const repo=repository(),opts=options(repo),data=structuredClone(seed);
  const image=await readFile(new URL('../site/assets/brand/favicon-16x16.png',import.meta.url));
  data.brands.push({id:'client-image-test',name:'Image test',url:'',image:`data:image/png;base64,${image.toString('base64')}`});
  const plan=await publishAction('publish/plan',{data,revision:null,fullSite:true},opts);
  const [file]=Object.keys(plan.uploads);assert.match(file,/^assets\/uploads\/[a-f0-9]{64}\.png$/);
  await uploadAll(plan,opts);
  await publishAction('publish/commit',{token:plan.token},opts);
  assert.equal(Buffer.compare(Buffer.from(repo.blobs.get(repo.tree.get('capocreative/'+file))),image),0);
  const publishedData=JSON.parse(new TextDecoder().decode(repo.blobs.get(repo.tree.get('capocreative/site-content.json'))));
  assert.equal(publishedData.brands[0].image,file);
});

test('static export preserves admin and root files as well as referenced uploaded pictures',async()=>{
  const repo=repository(),opts=options(repo),data=structuredClone(seed);
  const image=await readFile(new URL('../site/assets/brand/favicon-16x16.png',import.meta.url));
  await repo.put('admin/server/admin-api.mjs',new TextEncoder().encode('old admin code'));
  await repo.put('package.json',new TextEncoder().encode('{}'));
  await repo.put('_worker.js',new TextEncoder().encode('old worker'));
  await repo.put('capocreative/index.html',new TextEncoder().encode('old site'));
  await repo.put('capocreative/assets/uploads/legacy.png',image);
  data.brands.push({id:'legacy-client',name:'Existing client',image:'assets/uploads/legacy.png',url:''});
  const plan=await publishAction('publish/plan',{data,revision:initial,fullSite:true},opts);
  assert.equal(plan.deletedFiles,0);
  assert.ok(plan.files.every(file=>!file.path.startsWith('admin/')));
  await uploadAll(plan,opts);await publishAction('publish/commit',{token:plan.token},opts);
  assert.ok(repo.tree.has('admin/server/admin-api.mjs'));assert.ok(repo.tree.has('capocreative/index.html'));
  assert.ok(repo.tree.has('package.json'));assert.ok(repo.tree.has('_worker.js'));
  assert.deepEqual(Buffer.from(repo.blobs.get(repo.tree.get('capocreative/assets/uploads/legacy.png'))),image);
});

test('fresh exports remove obsolete site files while preserving every other repository file',async()=>{
  const repo=repository(),opts=options(repo);
  for(const name of ['old-page.html','unused/logo.png','CNAME','notes.txt'])await repo.put('capocreative/'+name,new TextEncoder().encode('old file'));
  await repo.put('admin/source.js',new TextEncoder().encode('admin preserved'));
  await repo.put('README.md',new TextEncoder().encode('readme preserved'));
  const plan=await publishAction('publish/plan',{data:seed,revision:initial,fullSite:true},opts);
  assert.equal(plan.deletedFiles,4);
  await uploadAll(plan,opts);await publishAction('publish/commit',{token:plan.token},opts);
  const expected=(await source.manifest()).map(file=>'capocreative/'+file.path).concat(['admin/source.js','README.md']).sort();
  assert.deepEqual([...repo.tree.keys()].sort(),expected);
  const treeCall=repo.calls.filter(call=>call.route==='/git/trees').at(-1);
  assert.equal(treeCall.body.base_tree,'current-tree');
  assert.ok(treeCall.body.tree.every(entry=>entry.path.startsWith('capocreative/')));
  assert.equal(repo.calls.at(-1).body.force,false);
});
