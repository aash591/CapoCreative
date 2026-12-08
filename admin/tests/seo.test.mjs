import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderSite, renderSEOFiles, validateContent } from '../server/content.mjs';
const seed=JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
const template=await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');

test('public HTML includes one title, canonical address, share cards and truthful structured data',()=>{
  const data=structuredClone(seed);data.settings.siteUrl='https://capocreative.in';
  const html=renderSite(template,data);
  assert.equal((html.match(/<title>/g)||[]).length,1);
  assert.equal((html.match(/name="description"/g)||[]).length,1);
  assert.match(html,/<link rel="canonical" href="https:\/\/capocreative.in\/">/);
  assert.match(html,/<meta property="og:image" content="https:\/\/capocreative.in\/assets\//);
  assert.match(html,/name="twitter:card" content="summary_large_image"/);
  const schema=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schema['@graph'][0].name,data.settings.siteName);
  assert.equal(schema['@graph'][0].knowsAbout.length,data.services.length);
  assert.ok(!schema['@graph'][0].address);assert.ok(!schema['@graph'][0].aggregateRating);
  assert.equal((html.match(/<h1\b/g)||[]).length,1);
  assert.match(html,/class="visually-hidden">Capo Creative Agency/);
});

test('SEO settings survive older drafts, reject invalid canonical URLs and escape script injection',()=>{
  const data=structuredClone(seed);
  delete data.settings.siteUrl;delete data.settings.seoTitle;delete data.settings.seoDescription;
  assert.equal(validateContent(data).settings.siteUrl,'https://capocreative.in/');
  for(const url of ['http://example.com','https://example.com/path','https://u:p@example.com','https://example.com/?q=a','javascript:alert(1)']) {
    data.settings.siteUrl=url;assert.throws(()=>validateContent(data));
  }
  data.settings.siteUrl='https://example.com/';data.settings.seoTitle='</title><script>alert(1)</script>';
  data.settings.seoDescription='</script><img src=x onerror=alert(1)>';
  const html=renderSite(template,data);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  const schema=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schema['@graph'][0].description,data.settings.seoDescription);
});

test('sitemap contains the canonical page only and robots points to the same domain',()=>{
  const data=structuredClone(seed);data.settings.siteUrl='https://changed.example/';
  const files=renderSEOFiles(data);
  assert.match(files['robots.txt'],/Sitemap: https:\/\/changed.example\/sitemap.xml/);
  assert.match(files['sitemap.xml'],/<loc>https:\/\/changed.example\/<\/loc>/);
  assert.equal((files['sitemap.xml'].match(/<loc>/g)||[]).length,1);
  assert.ok(!files['sitemap.xml'].includes('#'));assert.ok(!files['sitemap.xml'].includes('lastmod'));
});
