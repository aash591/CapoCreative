function initMobileNav(details) {
  if (!details) return null;
  const summary = typeof details.querySelector === 'function' ? details.querySelector('summary') : null;
  const panel = typeof details.querySelector === 'function' ? details.querySelector('.mobile-navigation-links') : null;
  if (!summary || !panel) return null;

  const reducedMotion = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener() {} };
  const desktop = typeof matchMedia === 'function'
    ? matchMedia('(min-width: 1001px)')
    : { matches: false, addEventListener() {} };

  let closing = false;
  let closeTimer = 0;
  let openRaf = 0;
  let onTransitionEnd = null;

  details.setAttribute('data-mobile-nav-ready', '');
  summary.setAttribute('aria-expanded', details.hasAttribute('open') ? 'true' : 'false');
  if (details.hasAttribute('open')) details.classList.add('is-open');

  function clearPending() {
    if (openRaf) {
      cancelAnimationFrame(openRaf);
      openRaf = 0;
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = 0;
    }
    if (onTransitionEnd) {
      panel.removeEventListener('transitionend', onTransitionEnd);
      onTransitionEnd = null;
    }
  }

  function finishClose() {
    clearPending();
    closing = false;
    details.classList.remove('is-open');
    details.removeAttribute('open');
    summary.setAttribute('aria-expanded', 'false');
  }

  function open() {
    clearPending();
    closing = false;
    details.setAttribute('open', '');
    summary.setAttribute('aria-expanded', 'true');
    if (reducedMotion.matches) {
      details.classList.add('is-open');
      return;
    }
    void panel.offsetHeight;
    openRaf = requestAnimationFrame(() => {
      openRaf = 0;
      if (!closing) details.classList.add('is-open');
    });
  }

  function close() {
    if (!details.hasAttribute('open') && !closing) return;
    clearPending();
    if (reducedMotion.matches || !details.classList.contains('is-open')) {
      finishClose();
      return;
    }
    closing = true;
    summary.setAttribute('aria-expanded', 'false');
    details.classList.remove('is-open');
    onTransitionEnd = event => {
      if (event.target === panel && (event.propertyName === 'transform' || event.propertyName === 'opacity')) {
        finishClose();
      }
    };
    panel.addEventListener('transitionend', onTransitionEnd);
    closeTimer = setTimeout(finishClose, 420);
  }

  details._closeAnimated = close;

  summary.addEventListener('click', event => {
    event.preventDefault();
    if (details.hasAttribute('open') && !closing) close();
    else open();
  });

  panel.addEventListener('click', event => {
    const link = event.target && typeof event.target.closest === 'function' ? event.target.closest('a') : null;
    if (link) close();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('click', event => {
      if (details.hasAttribute('open') && !closing && typeof details.contains === 'function' && !details.contains(event.target)) {
        close();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && details.hasAttribute('open') && !closing) {
        close();
        if (typeof summary.focus === 'function') summary.focus();
      }
    });
  }

  desktop.addEventListener('change', event => {
    if (event.matches) finishClose();
  });

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches && closing) finishClose();
  });

  return { open, close, finishClose };
}

if (typeof document !== 'undefined') {
  for (const nav of document.querySelectorAll('.mobile-navigation')) initMobileNav(nav);
}
