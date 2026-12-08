import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderSite, validateContent, SOCIAL_PLATFORMS } from '../server/content.mjs';

const seed=JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
const template=await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');
const data=()=>{
  const input=structuredClone(seed);
  input.settings.socialLinks=Object.fromEntries(SOCIAL_PLATFORMS.map(platform=>[platform.key,{url:'',enabled:true}]));
  return input;
};

test('unconfigured social links produce no icons or old agency links',()=>{
  const input=data();delete input.settings.socialLinks;
  const html=renderSite(template,input);
  assert.ok(!html.includes('class="footer-social-media-links"'));
  assert.ok(!html.includes('instagram.com/thebetteragency'));
  assert.ok(!html.includes('linkedin.com/company/thebetteragency'));
});
test('LinkedIn appears only when a URL is supplied and visibility is enabled',()=>{
  const input=data();
  input.settings.socialLinks.linkedin={url:'https://www.linkedin.com/company/capo/',enabled:true};
  const html=renderSite(template,input);
  assert.match(html,/href="https:\/\/www.linkedin.com\/company\/capo\/"/);
  assert.match(html,/aria-label="LinkedIn"/);assert.match(html,/src="assets\/icons\/linkedin.svg"/);
  assert.match(html,/rel="noopener noreferrer"/);
  assert.ok(!html.includes('aria-label="Instagram"'));
  input.settings.socialLinks.linkedin.enabled=false;
  assert.ok(!renderSite(template,input).includes('aria-label="LinkedIn"'));
  assert.equal(validateContent(input).settings.socialLinks.linkedin.url,'https://www.linkedin.com/company/capo/');
});
test('blank URLs stay hidden even when their toggles are enabled',()=>{
  assert.ok(!renderSite(template,data()).includes('class="footer-social-media-link"'));
});
test('all supported social profiles survive validation and static rendering',()=>{
  const input=data();
  for(const platform of SOCIAL_PLATFORMS)input.settings.socialLinks[platform.key]={url:platform.key==='whatsapp'?'https://wa.me/919876543210':`https://example.com/${platform.key}`,enabled:true};
  const validated=validateContent(input);
  const html=renderSite(template,validated);
  assert.equal((html.match(/class="footer-social-media-link"/g)||[]).length,5);
  for(const platform of SOCIAL_PLATFORMS)assert.match(html,new RegExp(`aria-label="${platform.label}"`));
});
test('social links reject scripts, local paths, and invalid visibility settings',()=>{
  for(const url of ['javascript:alert(1)','data:text/html,test','#contact','assets/logo.png','http://example.com']){
    const input=data();input.settings.socialLinks.linkedin.url=url;assert.throws(()=>validateContent(input));
  }
  const input=data();input.settings.socialLinks.linkedin.enabled='yes';assert.throws(()=>validateContent(input));
});
