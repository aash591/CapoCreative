function initSmoothScroll(root = document) {
  if (!root || typeof window === 'undefined') return null;
  const docEl = root.documentElement;
  const reducedMotion = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener() {} };

  let currentY = window.scrollY || 0;
  let targetY = currentY;
  let lastAppliedY = currentY;
  let rafId = 0;
  let navRafId = 0;
  let lastTime = 0;
  let previousScrollBehavior = null;

  const maxScroll = () => Math.max(0, (docEl ? docEl.scrollHeight : 0) - (window.innerHeight || 0));
  const clamp = y => Math.max(0, Math.min(maxScroll(), y));

  function restoreScrollBehavior() {
    if (previousScrollBehavior !== null && docEl && docEl.style) {
      docEl.style.scrollBehavior = previousScrollBehavior;
      previousScrollBehavior = null;
    }
  }

  function applyScroll(y) {
    if (docEl && docEl.style && previousScrollBehavior === null) {
      previousScrollBehavior = docEl.style.scrollBehavior || '';
      docEl.style.scrollBehavior = 'auto';
    }
    try {
      window.scrollTo({ top: y, behavior: 'instant' });
    } catch {
      window.scrollTo(0, y);
    }
    lastAppliedY = window.scrollY || 0;
  }

  function stop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTime = 0;
    restoreScrollBehavior();
  }

  function tick(now) {
    if (reducedMotion.matches) {
      stop();
      return;
    }
    if (!lastTime) lastTime = now;
    const dt = Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.05);
    lastTime = now;
    const alpha = 1 - Math.exp(-11 * dt);
    currentY += (targetY - currentY) * alpha;
    if (Math.abs(targetY - currentY) <= 0.5) {
      currentY = targetY;
      applyScroll(currentY);
      rafId = 0;
      lastTime = 0;
      restoreScrollBehavior();
      return;
    }
    applyScroll(currentY);
    rafId = requestAnimationFrame(tick);
  }

  function scrollToTarget(y) {
    targetY = clamp(y);
    if (reducedMotion.matches) {
      stop();
      applyScroll(targetY);
      currentY = targetY;
      return;
    }
    if (!rafId) {
      currentY = window.scrollY || 0;
      lastAppliedY = currentY;
      lastTime = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function canNestedScroll(target, deltaY) {
    let el = target;
    while (el && el !== root.body && el !== docEl) {
      if (typeof getComputedStyle === 'function' && el.nodeType === 1) {
        const tag = el.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
        const style = getComputedStyle(el);
        const overflowY = style && style.overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') && el.scrollHeight > el.clientHeight + 1) {
          if ((deltaY < 0 && el.scrollTop > 0) || (deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) {
            return true;
          }
        }
      }
      el = el.parentElement;
    }
    return false;
  }

  function onWheel(event) {
    if (reducedMotion.matches || event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (canNestedScroll(event.target, event.deltaY)) return;
    const delta = event.deltaMode === 1
      ? event.deltaY * 40
      : event.deltaMode === 2
        ? event.deltaY * (window.innerHeight || 800)
        : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    if (!rafId) {
      currentY = window.scrollY || 0;
      targetY = currentY;
    }
    scrollToTarget(targetY + delta);
  }

  function getTargetOffset(target, id) {
    if (id === 'home' || id === 'top') return 0;
    const rect = target.getBoundingClientRect();
    let margin = 0;
    if (typeof getComputedStyle === 'function') {
      margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    }
    return rect.top + (window.scrollY || 0) - margin;
  }

  function onClick(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target && typeof event.target.closest === 'function' ? event.target.closest('a[href^="#"]') : null;
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href === '#') return;
    const id = href.slice(1);
    const target = root.getElementById(id);
    if (!target) return;
    event.preventDefault();
    const mobileNav = root.querySelector('.mobile-navigation[open]');
    if (mobileNav) {
      if (typeof mobileNav._closeAnimated === 'function') mobileNav._closeAnimated();
      else if (typeof mobileNav.removeAttribute === 'function') mobileNav.removeAttribute('open');
    }
    scrollToTarget(getTargetOffset(target, id));
    if (typeof history !== 'undefined' && typeof history.pushState === 'function' && window.location && window.location.hash !== href) {
      history.pushState(null, '', href);
    }
  }

  function updateActiveNav() {
    navRafId = 0;
    if (typeof root.querySelectorAll !== 'function') return;
    const links = [...root.querySelectorAll('.navbar-menu-link[href^="#"]')];
    if (!links.length) return;
    const scrollPos = window.scrollY || 0;
    const viewportBottom = scrollPos + (window.innerHeight || 0);
    const atBottom = docEl && docEl.scrollHeight > 0 && viewportBottom >= docEl.scrollHeight - 4;
    let activeHref = '#home';
    if (atBottom) {
      const last = links[links.length - 1];
      const lastTarget = root.getElementById(last.getAttribute('href').slice(1));
      if (lastTarget) activeHref = last.getAttribute('href');
    } else {
      const threshold = (window.innerHeight || 800) * 0.35;
      for (const link of links) {
        const href = link.getAttribute('href');
        const target = href && href.length > 1 ? root.getElementById(href.slice(1)) : null;
        if (target && target.getBoundingClientRect().top <= threshold) activeHref = href;
      }
    }
    for (const link of links) {
      const active = link.getAttribute('href') === activeHref;
      link.classList.toggle('is-active', active);
      const underline = typeof link.querySelector === 'function' ? link.querySelector('.navbar-menu-link-underline') : null;
      if (underline) underline.classList.toggle('is-active', active);
    }
  }

  function onScroll() {
    const actualY = window.scrollY || 0;
    if (Math.abs(actualY - lastAppliedY) > 2) {
      stop();
      currentY = actualY;
      targetY = actualY;
      lastAppliedY = actualY;
    }
    if (!navRafId) navRafId = requestAnimationFrame(updateActiveNav);
  }

  function onSync() {
    stop();
    currentY = clamp(window.scrollY || 0);
    targetY = currentY;
    lastAppliedY = currentY;
    updateActiveNav();
  }

  window.addEventListener('wheel', onWheel, { passive: false });
  root.addEventListener('click', onClick);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => {
    targetY = clamp(targetY);
    currentY = clamp(currentY);
    updateActiveNav();
  }, { passive: true });
  window.addEventListener('hashchange', onSync);
  window.addEventListener('blur', onSync);
  root.addEventListener('visibilitychange', () => { if (root.hidden) onSync(); });
  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) onSync(); });
  updateActiveNav();

  return { scrollToTarget, stop };
}

if (typeof document !== 'undefined') initSmoothScroll(document);
