import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {renderSite} from '../server/content.mjs';

const script=await readFile(new URL('../site/assets/js/brand-carousel.js',import.meta.url),'utf8');
function surface({mobile=true,reduced=false}={}){
  const timers=new Map();let nextTimer=1;
  const node=()=>{
    const events=new Map(),classes=new Set(),attributes=new Map();
    return {events,classes,attributes,addEventListener(name,fn){const list=events.get(name)||[];list.push(fn);events.set(name,list);},
      emit(name,event={}){for(const fn of events.get(name)||[])fn(event);},
      classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)},
      setAttribute:(key,value)=>attributes.set(key,value),removeAttribute:key=>attributes.delete(key),matches:()=>false};
  };
  const section=node(),scroller=node(),window=node(),document=node(),card=node(),secondCard=node();
  const button=node(),secondButton=node();
  for(const [tile,control] of [[card,button],[secondCard,secondButton]]){tile.querySelector=()=>control;control.closest=selector=>selector==='.client-brand-logo-wrap'?control:selector==='.client-brand'?tile:null;}
  const dots=[node(),node()];dots.forEach((dot,index)=>{dot.dataset={brandPage:String(index)};});
  scroller.scrollLeft=0;scroller.clientWidth=360;scroller.moves=[];
  scroller.scrollTo=options=>{scroller.moves.push(options);scroller.scrollLeft=options.left;scroller.emit('scroll');};
  section.querySelector=()=>scroller;
  section.querySelectorAll=selector=>selector==='.client-brands-page'?[node(),node()]:selector==='[data-brand-page]'?dots:selector==='.client-brand.is-pressed'&&card.classes.has('is-pressed')?[card]:[];
  section.contains=()=>false;
  card.closest=selector=>selector==='.client-brand'?card:null;
  document.hidden=false;document.querySelectorAll=()=>[];
  const context={window,document,matchMedia:query=>({matches:query.includes('reduced-motion')?reduced:mobile,addEventListener(){}}),
    setTimeout:(fn,delay)=>{const id=nextTimer++;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),
    requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame(){},Math};
  vm.createContext(context);vm.runInContext(script,context);context.initBrandCarousel(section);
  return {section,scroller,window,document,card,secondCard,button,secondButton,dots,timers};
}
test('mobile partners advance automatically and update the active page dot',()=>{
  const s=surface();assert.equal(s.timers.size,1);
  const [id,timer]=[...s.timers][0];s.timers.delete(id);timer.fn();
  assert.equal(s.scroller.moves[0].left,360);assert.equal(s.scroller.moves[0].behavior,'smooth');
  assert.equal(s.dots[1].attributes.get('aria-current'),'true');
});
test('tapping selects one logo in color until another is tapped',()=>{
  const s=surface();
  s.section.emit('click',{target:s.button,detail:1});
  assert.equal(s.card.classes.has('is-selected'),true);
  assert.equal(s.button.attributes.get('aria-pressed'),'true');
  s.window.emit('pointerup',{pointerId:1});
  assert.equal(s.card.classes.has('is-selected'),true);
  s.section.emit('click',{target:s.secondButton,detail:1});
  assert.equal(s.card.classes.has('is-selected'),false);
  assert.equal(s.button.attributes.get('aria-pressed'),'false');
  assert.equal(s.secondCard.classes.has('is-selected'),true);
  assert.equal(s.secondButton.attributes.get('aria-pressed'),'true');
});

test('swiping preserves the selected logo and never selects a logo under the finger',()=>{
  const s=surface();let prevented=false;
  s.section.emit('click',{target:s.button,detail:1});
  const press={target:s.secondButton,pointerId:1,pointerType:'touch',button:0,clientX:40,clientY:40,preventDefault(){prevented=true;}};
  s.scroller.emit('pointerdown',press);s.scroller.emit('touchstart',{touches:[{}]});
  assert.equal(s.timers.size,0);assert.equal(prevented,false);
  s.window.emit('pointermove',{pointerId:1,clientX:80,clientY:40});
  s.window.emit('pointercancel',{type:'pointercancel',pointerId:1});assert.equal(s.timers.size,0);
  s.window.emit('touchend',{touches:[]});assert.equal(s.timers.size,1);
  s.section.emit('click',{target:s.secondButton,detail:1});
  assert.equal(s.card.classes.has('is-selected'),true);assert.equal(s.secondCard.classes.has('is-selected'),false);
});

test('desktop and reduced-motion preferences do not auto-advance',()=>{
  assert.equal(surface({mobile:false}).timers.size,0);
  assert.equal(surface({reduced:true}).timers.size,0);
});
test('24 logos render as pages of nine, nine and six with accessible pagination',async()=>{
  const data=JSON.parse(await readFile(new URL('../site/content/site.json',import.meta.url),'utf8'));
  const template=await readFile(new URL('../site/templates/home.html',import.meta.url),'utf8');
  const html=renderSite(template,data);
  const pages=[...html.matchAll(/<ul class="client-brands-page"[^>]*>([\s\S]*?)<\/ul>/g)];
  assert.equal(pages.length,3);
  assert.deepEqual(pages.map(page=>(page[1].match(/class="client-brand"/g)||[]).length),[9,9,6]);
  assert.equal((html.match(/data-brand-page="\d"/g)||[]).length,3);
  assert.ok(!html.includes('client-brand-color-toggle'));
  assert.match(html,/src="assets\/js\/brand-carousel.js"/);
});
