import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { publishAction, gitBlobSHA } from '../server/publish.mjs';
import { createPublicationSource } from '../server/publication-source.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const seed=JSON.parse(await readFile(new URL('../../capocreative/content/site.json',import.meta.url),'utf8'));
const template=await readFile(new URL('../../capocreative/templates/home.html',import.meta.url),'utf8');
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
    if(route==='/contents/.capo-initialized') {
      assert.equal(method,'PUT');assert.equal(head,null);head=initial;
      return {commit:{sha:head}};
    }
    if(route.startsWith('/contents/')) {
      if(!tree.has('capocreative/content/site.json'))throw Object.assign(new Error('Missing content'),{githubStatus:404});
      return {content:'existing'};
    }
    if(route.startsWith('/git/commits/'))return {tree:{sha:'current-tree'}};
    if(route.startsWith('/git/trees/') && method==='GET')return {tree:[...tree].map(([path,sha])=>({path,sha,type:'blob'})),truncated:false};
    if(route==='/git/blobs') {
      const bytes=Uint8Array.from(Buffer.from(body.content,'base64'));
      const sha=await gitBlobSHA(bytes);blobs.set(sha,bytes);return {sha};
    }
    if(route==='/git/trees') {
      assert.equal(body.base_tree,'current-tree');nextTree=new Map(tree);
      for(const entry of body.tree){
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
  return {github,calls,blobs,get head(){return head},get tree(){return tree},moveHead(){head='c'.repeat(40)}};
}
const options=repo=>({github:repo.github,sourceManifest:source.manifest,sourceFile:source.file,
  asset:async path=>path.includes('site.json')?JSON.stringify(seed):template,sign,verify,repository:'test/capo',branch:'main'});
async function uploadAll(plan,opts) {
  for(let i=0;i<plan.files.length;i+=3){
    const paths=plan.files.slice(i,i+3).map(file=>file.path);
    await publishAction('publish/upload',{token:plan.token,paths,uploads:plan.uploads},opts);
  }
}

test('full publication initializes an empty repo and publishes every required source asset',async()=>{
  const repo=repository(),opts=options(repo);
  const plan=await publishAction('publish/plan',{data:seed,revision:null,fullSite:true},opts);
  assert.equal(plan.initialized,true);assert.ok(plan.files.length>60);
  for(const path of ['package.json','scripts/build.mjs','admin/server/admin-api.mjs','admin/cloudflare/worker.mjs','admin/cloudflare/_headers','admin/cloudflare/_routes.json','capocreative/assets/brand/capo-newspaper-banner.png','capocreative/templates/home.html'])assert.ok(plan.files.some(file=>file.path===path),path);
  assert.ok(!plan.files.some(file=>/(^|\/)\.env$|GITHUB_TOKEN=.+|^dist\//.test(file.path)));
  await uploadAll(plan,opts);
  const result=await publishAction('publish/commit',{token:plan.token},opts);
  assert.equal(result.revision,published);assert.equal(repo.tree.size,plan.files.length);
  // Reconstruct exactly what GitHub receives and ensure it can build independently.
  const temporary=await mkdtemp(path.join(tmpdir(),'capo-publish-'));
  try {
    for(const [name,sha] of repo.tree){
      const target=path.join(temporary,name);
      await mkdir(path.dirname(target),{recursive:true});await writeFile(target,repo.blobs.get(sha));
    }
    await promisify(execFile)(process.execPath,['scripts/build.mjs'],{cwd:temporary});
    assert.match(await readFile(path.join(temporary,'dist/index.html'),'utf8'),/Capo/);
    assert.ok((await readFile(path.join(temporary,'dist/_worker.js'),'utf8')).includes('publish/plan'));
  }finally{
    if(path.dirname(temporary)!==path.resolve(tmpdir()) || !path.basename(temporary).startsWith('capo-publish-'))throw new Error('Unsafe temporary build path.');
    await rm(temporary,{recursive:true,force:true});
  }
  const second=await publishAction('publish/plan',{data:seed,revision:published,fullSite:true},opts);
  assert.equal(second.files.length,0);assert.equal(second.skippedFiles,plan.totalFiles);
  const noOp=await publishAction('publish/commit',{token:second.token},opts);assert.equal(noOp.revision,published);
});
test('publication source excludes credentials, generated output, and traversal paths',async()=>{
  const manifest=await source.manifest();
  assert.ok(!manifest.some(file=>file.path==='admin/.env'||file.path.startsWith('dist/')));
  const example=new TextDecoder().decode(await source.file('admin/.env.example'));
  assert.match(example,/GITHUB_TOKEN=\n/);assert.match(example,/ADMIN_SESSION_SECRET=\n/);
  for(const path of ['admin/.env','../.env','capocreative/../admin/.env','dist/index.html'])await assert.rejects(source.file(path));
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
  const path=plan.files.find(file=>file.path==='package.json').path;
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
  assert.equal(repo.calls.filter(call=>call.route==='/contents/.capo-initialized').length,1);
});

test('new dashboard images are published alongside the complete site',async()=>{
  const repo=repository(),opts=options(repo),data=structuredClone(seed);
  const image=await readFile(new URL('../../capocreative/assets/brand/favicon-16x16.png',import.meta.url));
  data.brands.push({id:'client-image-test',name:'Image test',url:'',image:`data:image/png;base64,${image.toString('base64')}`});
  const plan=await publishAction('publish/plan',{data,revision:null,fullSite:true},opts);
  const [file]=Object.keys(plan.uploads);assert.match(file,/^capocreative\/assets\/uploads\/[a-f0-9]{64}\.png$/);
  await uploadAll(plan,opts);
  await publishAction('publish/commit',{token:plan.token},opts);
  assert.equal(Buffer.compare(Buffer.from(repo.blobs.get(repo.tree.get(file))),image),0);
  const publishedData=JSON.parse(new TextDecoder().decode(repo.blobs.get(repo.tree.get('capocreative/content/site.json'))));
  assert.equal(publishedData.brands[0].image,file.replace('capocreative/',''));
});
