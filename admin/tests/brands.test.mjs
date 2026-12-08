import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {renderSite} from '../server/content.mjs';
import {handleAdmin} from '../server/admin-api.mjs';

const seed=JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
const template=await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');
test('all supplied brand logos have readable filenames and render in the partner grid',async()=>{
  assert.equal(seed.brands.length,24);
  const html=renderSite(template,seed);
  assert.match(html,/Trusted by/);assert.match(html,/Our brand partners/);assert.match(html,/See the work/);
  assert.equal((html.match(/class="client-brand"/g)||[]).length,24);
  for(const brand of seed.brands){
    assert.match(brand.image,/^assets\/workedwith\/[a-z0-9-]+\.jpeg$/);
    await access(new URL('../site/'+brand.image,import.meta.url));
    assert.ok(html.includes(`src="${brand.image}"`));
  }
});
test('the local brand import is available to the editor without changing remote content',async()=>{
  const imported=JSON.parse(await readFile(new URL('../site/workedwith-import.json',import.meta.url),'utf8'));
  const response=await handleAdmin(new Request('http://localhost:3001/api/admin/content'),{},
    {local:true,asset:async()=>JSON.stringify(seed),workspaceBrandImport:async()=>imported});
  assert.equal(response.status,200);
  const result=await response.json();assert.equal(result.workspaceBrandImport.brands.length,24);
  assert.equal(result.workspaceBrandImport.id,imported.id);
});
