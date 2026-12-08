import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {renderSite,validateContent,normalizeWhatsAppNumber} from '../server/content.mjs';
import {handleAdmin} from '../server/admin-api.mjs';
import {createMemorySessionStore} from '../server/sessions.mjs';

const seed=JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
const template=await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');
const chatScript=await readFile(new URL('../site/assets/js/chat-widget.js',import.meta.url),'utf8');
const expectedWhatsAppURL='https://wa.me/919876543210?text=Hi%20Capo%20Creative%20Agency%2C%20I%20would%20like%20to%20discuss%20a%20project.';
const configured=()=>{
  const data=structuredClone(seed);
  data.settings.socialLinks.whatsapp={number:'+91 98765 43210',enabled:true};
  return data;
};
function chatSurface({mobile=false,reduced=false,hidden=false}={}){
  let nextTimer=1,nextFrame=1;
  const timers=new Map(),frames=new Map();
  const makeNode=()=>{
    const events=new Map(),classes=new Set(),attributes=new Map();
    return {
      events,classes,attributes,offsetHeight:100,
      addEventListener(name,fn){const list=events.get(name)||[];list.push(fn);events.set(name,list);},
      removeEventListener(name,fn){events.set(name,(events.get(name)||[]).filter(item=>item!==fn));},
      emit(name,event={}){for(const fn of [...(events.get(name)||[])])fn(event);},
      classList:{add:n=>classes.add(n),remove:n=>classes.delete(n),contains:n=>classes.has(n)},
      setAttribute:(k,v)=>attributes.set(k,String(v)),
      removeAttribute:k=>attributes.delete(k),
      hasAttribute:k=>attributes.has(k),
    };
  };
  const details=makeNode(),summary=makeNode(),panel=makeNode();
  details.setAttribute('open','');
  summary.focus=()=>{};
  details.querySelector=s=>s==='summary'?summary:s==='.chat-widget-panel'?panel:null;
  const document={...makeNode(),hidden,querySelectorAll:s=>s==='.chat-widget'?[details]:[]};
  const context={
    document,
    matchMedia:q=>({matches:q.includes('reduced-motion')?reduced:q.includes('max-width')?mobile:false,addEventListener(){}}),
    setTimeout:(fn,delay)=>{const id=nextTimer++;timers.set(id,{fn,delay});return id;},
    clearTimeout:id=>timers.delete(id),
    requestAnimationFrame:fn=>{const id=nextFrame++;frames.set(id,fn);return id;},
    cancelAnimationFrame:id=>frames.delete(id),
  };
  vm.createContext(context);vm.runInContext(chatScript,context);
  const flushFrames=()=>{for(const [id,fn] of [...frames.entries()]){frames.delete(id);fn();}};
  return {details,summary,panel,document,timers,frames,flushFrames};
}
test('WhatsApp number controls widget, footer icon, and all Contact Us destinations with prefilled message',()=>{
  const data=configured(),validated=validateContent(data),html=renderSite(template,data);
  assert.equal(validated.settings.socialLinks.whatsapp.number,'919876543210');
  assert.equal(validated.settings.contactUrl,expectedWhatsAppURL);
  assert.match(html,/<details class="chat-widget" open>/);
  assert.match(html,/Welcome to Capo Creative Agency!/);
  assert.match(html,/aria-label="WhatsApp"/);
  assert.equal(html.split(`href="${expectedWhatsAppURL}"`).length-1,5);
  assert.ok(!html.includes('href="https://thebetteragency.in/contact-us/"'));
  assert.match(html,/<script defer src="assets\/js\/chat-widget\.js"><\/script>/);
});
test('turning Show off hides WhatsApp surfaces and preserves the contact destination',()=>{
  const data=configured();data.settings.socialLinks.whatsapp.enabled=false;
  const html=renderSite(template,data);
  assert.ok(!html.includes('class="chat-widget"'));assert.ok(!html.includes('aria-label="WhatsApp"'));
  assert.ok(!html.includes('chat-widget.js'));
  assert.equal(html.split(`href="${expectedWhatsAppURL}"`).length-1,3);
});
test('blank WhatsApp numbers hide widget and footer without using another agency number',()=>{
  const data=configured();data.settings.socialLinks.whatsapp.number='';
  const html=renderSite(template,data);
  assert.ok(!html.includes('class="chat-widget"'));assert.ok(!html.includes('href="https://wa.me/'));
  assert.equal(validateContent(data).settings.contactUrl,'#contact');
});
test('international numbers and wa.me links normalize safely',()=>{
  assert.equal(normalizeWhatsAppNumber('+1 (202) 555-0123'),'12025550123');
  assert.equal(normalizeWhatsAppNumber('https://wa.me/919876543210'),'919876543210');
  for(const value of ['123','0987654321','javascript:alert(1)','abc123456789','https://evil.example/919876543210'])assert.throws(()=>normalizeWhatsAppNumber(value));
});

test('WhatsApp values from an older editor are not lost behind an empty number field',()=>{
  const data=configured();
  data.settings.socialLinks.whatsapp={number:'',url:'+91 98765 43210',enabled:true};
  const result=validateContent(data);
  assert.equal(result.settings.socialLinks.whatsapp.number,'919876543210');
  assert.match(renderSite(template,data),/class="chat-widget"/);
  data.settings.socialLinks.whatsapp.url='https://wa.me/919876543210';
  assert.equal(validateContent(data).settings.socialLinks.whatsapp.number,'919876543210');
});

test('local drafts update the static localhost preview without publishing to GitHub',async()=>{
  let written;
  const origin='http://localhost:3001';
  const request=new Request(origin+'/api/admin/local-preview',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({data:configured()})});
  const response=await handleAdmin(request,{}, {local:true,asset:async()=>template,onLocalPreview:async(data,html)=>written={data,html},
    fetch:async()=>{throw new Error('Local preview must not call GitHub.');}});
  assert.equal(response.status,200);assert.equal((await response.json()).updated,true);
  assert.match(written.html,/class="chat-widget"/);
  assert.equal(written.data.settings.socialLinks.whatsapp.number,'919876543210');
});

test('local-preview endpoint cannot mutate a deployed public site',async()=>{
  const origin='https://admin.example',env={ADMIN_PASSWORD:'test-password',ADMIN_SESSION_SECRET:'a-long-test-session-secret-at-least-32-characters'};
  const req=(action,body,cookie)=>new Request(origin+'/api/admin/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
  const sessionStore=createMemorySessionStore();
  const login=await handleAdmin(req('login',{password:env.ADMIN_PASSWORD}),env,{sessionStore,asset:async()=>template});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  let wrote=false;
  const response=await handleAdmin(req('local-preview',{data:configured()},cookie),env,{sessionStore,asset:async()=>template,onLocalPreview:async()=>{wrote=true;}});
  assert.equal(response.status,404);assert.equal(wrote,false);
});

test('chat widget stays expanded on desktop by default and collapses cleanly on click or Escape',()=>{
  const s=chatSurface({mobile:false});
  assert.equal(s.details.hasAttribute('open'),true);
  assert.equal(s.details.classes.has('is-open'),true);
  assert.equal(s.summary.attributes.get('aria-expanded'),'true');
  assert.equal(s.timers.size,0);
  s.summary.emit('click',{preventDefault(){}});
  assert.equal(s.details.classes.has('is-open'),false);
  s.panel.emit('transitionend',{target:s.panel,propertyName:'transform'});
  assert.equal(s.details.hasAttribute('open'),false);
  s.summary.emit('click',{preventDefault(){}});
  s.flushFrames();
  assert.equal(s.details.hasAttribute('open'),true);
  assert.equal(s.details.classes.has('is-open'),true);
  s.document.emit('keydown',{key:'Escape'});
  s.panel.emit('transitionend',{target:s.panel,propertyName:'opacity'});
  assert.equal(s.details.hasAttribute('open'),false);
});

test('chat widget starts collapsed on mobile, expands after delay, and cancels auto-expand if toggled manually',()=>{
  const s=chatSurface({mobile:true});
  assert.equal(s.details.hasAttribute('open'),false);
  assert.equal(s.details.classes.has('is-open'),false);
  assert.equal(s.summary.attributes.get('aria-expanded'),'false');
  assert.equal(s.timers.size,1);
  const [id,timer]=[...s.timers.entries()][0];
  assert.equal(timer.delay,3500);
  s.timers.delete(id);
  timer.fn();
  s.flushFrames();
  assert.equal(s.details.hasAttribute('open'),true);
  assert.equal(s.details.classes.has('is-open'),true);

  const manual=chatSurface({mobile:true});
  assert.equal(manual.timers.size,1);
  manual.summary.emit('click',{preventDefault(){}});
  assert.equal(manual.timers.size,0);
  manual.flushFrames();
  assert.equal(manual.details.hasAttribute('open'),true);
});
