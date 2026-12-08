import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleAdmin as handleAdminRequest } from '../server/admin-api.mjs';
import { createMemorySessionStore } from '../server/sessions.mjs';
import { renderSite, validateContent, prepareUploads } from '../server/content.mjs';

const seed = JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
seed.brands=[];
const template = await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');
const clone = () => structuredClone(seed);
const origin = 'https://capo.example';
const head = 'a'.repeat(40), next = 'b'.repeat(40);
const asset = async file => file.includes('site.json') ? JSON.stringify(seed) : template;
const env = { ADMIN_PASSWORD:'a-test-password', ADMIN_SESSION_SECRET:'a-secure-test-key-that-is-at-least-32-characters' };
const sessionStore = createMemorySessionStore();
const handleAdmin = (request, env, options) => handleAdminRequest(request, env, { sessionStore, ...options });
function request(action,body,cookie) {
  return new Request(`${origin}/api/admin/${action}`,{
    method:body===undefined?'GET':'POST',headers:{Origin:origin,...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
}
async function signIn() {
  const response=await handleAdmin(request('login',{password:env.ADMIN_PASSWORD}),env,{asset});
  assert.equal(response.status,200);
  const cookie=response.headers.get('set-cookie');
  assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Strict/);
  return cookie.split(';')[0];
}
function mockGitHub({changed=false}={}) {
  const calls=[];
  return {calls,fetch:async(url,options)=>{
    const route=new URL(url).pathname.replace('/repos/aash591/CapoCreative','');
    const body=options.body?JSON.parse(options.body):null;
    calls.push({route,method:options.method,body});
    let response;
    if(route.startsWith('/git/ref/'))response={object:{sha:changed?next:head}};
    else if(route===`/git/commits/${head}`)response={tree:{sha:'existing-tree'}};
    else if(route==='/git/blobs')response={sha:'uploaded-blob'};
    else if(route==='/git/trees/existing-tree')response={tree:[],truncated:false};
    else if(route==='/git/trees')response={sha:'new-tree'};
    else if(route==='/git/commits')response={sha:next};
    else if(route.startsWith('/git/refs/'))response={object:{sha:next}};
    else if(route==='/contents/capocreative/site-content.json')response={content:Buffer.from(JSON.stringify(seed)).toString('base64')};
    else throw new Error(`Unexpected GitHub route ${route}`);
    return Response.json(response);
  }};
}
const githubEnv={...env,GITHUB_OWNER:'aash591',GITHUB_REPO:'CapoCreative',GITHUB_BRANCH:'main',GITHUB_TOKEN:'test-token-only'};

test('public HTML is static and escapes editable text',()=>{
  const data=clone();data.services[0].title='<script>alert(1)</script>';
  const html=renderSite(template,data);
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(!html.includes('{{'));assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('id="brands"'));
});
test('brand section appears only when real brands have been added',()=>{
  const data=clone();data.brands.push({id:'client-one',name:'Client & Co',image:'assets/logo.png',url:'https://example.com'});
  const html=renderSite(template,data);
  assert.match(html,/id="brands"/);assert.match(html,/Client &amp; Co/);
});
test('rejects unsafe links, image paths, and CSS injection',()=>{
  const data=clone();data.services[0].url='javascript:alert(1)';assert.throws(()=>validateContent(data));
  data.services[0].url='#contact';data.settings.logo='assets/../.env';assert.throws(()=>validateContent(data));
  data.settings.logo='assets/logo.png';data.settings.backgroundColor='red;display:none';assert.throws(()=>validateContent(data));
});
test('uploads get immutable content-hashed paths, and fake images are rejected',async()=>{
  const data=clone();const image=await readFile(new URL('../site/assets/brand/favicon-16x16.png',import.meta.url));
  data.services[0].image=`data:image/png;base64,${image.toString('base64')}`;
  const result=await prepareUploads(data);
  assert.equal(result.uploads.size,1);assert.match(result.data.services[0].image,/^assets\/uploads\/[a-f0-9]{64}\.png$/);
  data.services[0].image='data:image/png;base64,aGVsbG8=';
  await assert.rejects(prepareUploads(data),/not a supported image/);
});
test('production requires secrets and authentication',async()=>{
  assert.equal((await handleAdmin(request('session'),{}, {asset})).status,503);
  assert.equal((await handleAdmin(request('content'),env,{asset})).status,401);
  assert.equal((await handleAdmin(request('login',{password:'wrong'}),env,{asset})).status,401);
});
test('session cookie authenticates requests and logout clears it',async()=>{
  const cookie=await signIn();
  assert.equal((await handleAdmin(request('content',undefined,cookie),env,{asset})).status,200);
  assert.equal((await handleAdmin(request('content',undefined,cookie+'tampered'),env,{asset})).status,401);
  const logout=await handleAdmin(request('logout',{},cookie),env,{asset});assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
  assert.equal((await handleAdmin(request('content',undefined,cookie),env,{asset})).status,401);
});

test('password changes invalidate existing sessions and logout preserves other sessions', async () => {
  const first = await signIn(), second = await signIn();
  assert.equal((await handleAdmin(request('content',undefined,first),{...env,ADMIN_PASSWORD:'changed-password'},{asset})).status,401);
  await handleAdmin(request('logout',{},first),env,{asset});
  assert.equal((await handleAdmin(request('content',undefined,second),env,{asset})).status,200);
});

test('production sign-in works without optional storage and reports that revocation is unavailable', async () => {
  const response = await handleAdminRequest(request('login',{password:env.ADMIN_PASSWORD}),env,{asset});
  assert.equal(response.status,200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  await handleAdminRequest(request('logout',{},cookie),env,{asset});
  const session = await (await handleAdminRequest(request('session',undefined,cookie),env,{asset})).json();
  assert.equal(session.authenticated,true);
  assert.equal(session.sessionRevocationAvailable,false);
});
test('cross-origin publish requests are rejected before writes',async()=>{
  const r=new Request(`${origin}/api/admin/publish`,{method:'POST',headers:{Origin:'https://attacker.example','Content-Type':'application/json'},body:'{}'});
  assert.equal((await handleAdmin(r,env,{asset})).status,403);
});
test('local preview works without GitHub but publish is explicitly unavailable',async()=>{
  const options={asset,local:true};
  assert.equal((await handleAdmin(request('content'),{},options)).status,200);
  const preview=await handleAdmin(request('preview',{data:seed}),{},options);
  assert.equal(preview.status,200);assert.match((await preview.json()).html,/<base href="\/">/);
  assert.equal((await handleAdmin(request('publish/plan',{data:seed,revision:null,fullSite:true}),{},options)).status,503);
});
test('authenticated publication plans contain only root-level static files',async()=>{
  const mock=mockGitHub(),cookie=await signIn();
  const response=await handleAdmin(request('publish/plan',{data:seed,revision:head,fullSite:false},cookie),githubEnv,{asset,fetch:mock.fetch});
  assert.equal(response.status,200);
  const plan=await response.json();assert.deepEqual(plan.files.map(file=>file.path).sort(),['index.html','robots.txt','site-content.json','sitemap.xml']);
  assert.ok(mock.calls.every(call=>call.method==='GET'));
});
test('stale drafts cannot overwrite a newer repository revision',async()=>{
  const mock=mockGitHub({changed:true}),cookie=await signIn();
  const response=await handleAdmin(request('publish/plan',{data:seed,revision:head,fullSite:false},cookie),githubEnv,{asset,fetch:mock.fetch});
  assert.equal(response.status,409);assert.equal(mock.calls.length,1);
});
test('authenticated content reads use one pinned Git revision',async()=>{
  const mock=mockGitHub(),cookie=await signIn();
  const response=await handleAdmin(request('content',undefined,cookie),githubEnv,{asset,fetch:mock.fetch});
  assert.equal(response.status,200);assert.equal((await response.json()).revision,head);
});

test('empty GitHub repository opens bundled content without invalidating sign-in',async()=>{
  const cookie=await signIn();
  const options={asset,fetch:async()=>Response.json({message:'Git Repository is empty.'},{status:409})};
  const response=await handleAdmin(request('content',undefined,cookie),githubEnv,options);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.publishReady,false);assert.equal(result.revision,null);
  assert.equal(result.data.services.length,seed.services.length);
  assert.match(result.warning,/repository is empty/);
  const session=await handleAdmin(request('session',undefined,cookie),githubEnv,options);
  assert.equal((await session.json()).authenticated,true);
});

test('missing repository content opens an unpublished draft with publishing disabled',async()=>{
  const cookie=await signIn();
  const options={asset,fetch:async()=>Response.json({message:'Not Found'},{status:404})};
  const response=await handleAdmin(request('content',undefined,cookie),githubEnv,options);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.publishReady,false);assert.match(result.warning,/not found/);
});

test('GitHub permission errors remain content errors, not admin authentication errors',async()=>{
  const cookie=await signIn();
  const options={asset,fetch:async()=>Response.json({message:'Forbidden'},{status:403})};
  const response=await handleAdmin(request('content',undefined,cookie),githubEnv,options);
  assert.equal(response.status,502);assert.match((await response.json()).error,/GitHub access was denied/);
  const session=await handleAdmin(request('session',undefined,cookie),githubEnv,options);
  assert.equal((await session.json()).authenticated,true);
});
