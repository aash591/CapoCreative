function initBrandCarousel(section) {
  const scroller=section.querySelector('.client-brands-pages');
  const pages=[...section.querySelectorAll('.client-brands-page')];
  const dots=[...section.querySelectorAll('[data-brand-page]')];
  if(!scroller || !pages.length)return;
  const mobile=matchMedia('(max-width: 650px)');
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let timer,frame,index=0,visible=true,pointer=null,touching=false,keyboardFocus=false,selected=null,suppressClick=false;
  const stop=()=>clearTimeout(timer);
  const selectLogo=card=>{
    if(selected){selected.classList.remove('is-selected');selected.querySelector('.client-brand-logo-wrap').setAttribute('aria-pressed','false');}
    selected=card;
    if(selected){selected.classList.add('is-selected');selected.querySelector('.client-brand-logo-wrap').setAttribute('aria-pressed','true');}
  };
  function updateDots() {
    index=mobile.matches?Math.max(0,Math.min(pages.length-1,Math.round(scroller.scrollLeft/Math.max(1,scroller.clientWidth)))):0;
    dots.forEach((dot,i)=>{
      if(i===index)dot.setAttribute('aria-current','true');
      else dot.removeAttribute('aria-current');
    });
  }
  function goTo(target) {
    if(!mobile.matches)return;
    const next=(target+pages.length)%pages.length;
    scroller.scrollTo({left:next*scroller.clientWidth,behavior:reducedMotion.matches?'auto':'smooth'});
  }
  function resume(delay=4500) {
    stop();
    if(!mobile.matches || reducedMotion.matches || pages.length<2 || !visible || document.hidden || pointer || touching || keyboardFocus)return;
    timer=setTimeout(()=>{goTo(index+1);resume();},delay);
  }
  scroller.addEventListener('scroll',()=>{
    cancelAnimationFrame(frame);frame=requestAnimationFrame(updateDots);
    resume(5000);
  },{passive:true});
  scroller.addEventListener('pointerdown',event=>{
    if(event.button!==undefined && event.button!==0)return;
    pointer={id:event.pointerId,x:event.clientX,y:event.clientY};suppressClick=false;stop();
    // Leave the pointer uncaptured and do not preventDefault: the browser owns
    // the horizontal drag, momentum, snapping, and vertical page scrolling.
  },{passive:true});
  window.addEventListener('pointermove',event=>{
    if(pointer?.id===event.pointerId && Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)>8)suppressClick=true;
  },{passive:true});
  const release=event=>{
    if(pointer && pointer.id!==event.pointerId)return;
    if(event.type==='pointercancel')suppressClick=true;
    pointer=null;resume(5000);
  };
  window.addEventListener('pointerup',release,{passive:true});
  window.addEventListener('pointercancel',release,{passive:true});
  scroller.addEventListener('touchstart',event=>{touching=event.touches.length>0;stop();},{passive:true});
  const releaseTouch=event=>{touching=event.touches.length>0;if(!touching){pointer=null;resume(5000);}};
  window.addEventListener('touchend',releaseTouch,{passive:true});
  window.addEventListener('touchcancel',releaseTouch,{passive:true});
  section.addEventListener('click',event=>{
    const dot=event.target.closest('[data-brand-page]');
    if(dot){goTo(Number(dot.dataset.brandPage));resume(5000);}
    const logo=event.target.closest('.client-brand-logo-wrap');
    if(mobile.matches && logo && (!suppressClick || event.detail===0))selectLogo(logo.closest('.client-brand'));
  });
  scroller.addEventListener('keydown',event=>{
    if(!mobile.matches || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    goTo(event.key==='Home'?0:event.key==='End'?pages.length-1:index+(event.key==='ArrowRight'?1:-1));
  });
  section.addEventListener('focusin',event=>{
    if(event.target.matches(':focus-visible')){keyboardFocus=true;stop();}
  });
  section.addEventListener('focusout',()=>{
    setTimeout(()=>{keyboardFocus=section.contains(document.activeElement)&&document.activeElement.matches(':focus-visible');resume();},0);
  });
  document.addEventListener('visibilitychange',()=>{pointer=null;touching=false;resume();});
  window.addEventListener('blur',()=>{pointer=null;touching=false;stop();});
  window.addEventListener('focus',()=>resume());
  mobile.addEventListener('change',()=>{selectLogo(null);scroller.scrollLeft=0;updateDots();resume();});
  reducedMotion.addEventListener('change',()=>resume());
  window.addEventListener('resize',()=>{updateDots();resume();},{passive:true});
  if(typeof IntersectionObserver!=='undefined'){
    new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;resume();},{threshold:.15}).observe(section);
  }
  updateDots();resume();
}

if(typeof document!=='undefined')for(const section of document.querySelectorAll('[data-brand-carousel]'))initBrandCarousel(section);
