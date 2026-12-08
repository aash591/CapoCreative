function initChatWidget(details, { mobileExpandDelay = 3500 } = {}) {
  if (!details) return null;
  const summary = typeof details.querySelector === 'function' ? details.querySelector('summary') : null;
  const panel = typeof details.querySelector === 'function' ? details.querySelector('.chat-widget-panel') : null;
  if (!summary || !panel) return null;

  const mobile = typeof matchMedia === 'function'
    ? matchMedia('(max-width: 700px)')
    : { matches: false, addEventListener() {} };
  const reducedMotion = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener() {} };

  let closing = false;
  let userInteracted = false;
  let expandTimer = 0;
  let closeTimer = 0;
  let openRaf = 0;
  let onTransitionEnd = null;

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

  function clearExpandTimer() {
    if (expandTimer) {
      clearTimeout(expandTimer);
      expandTimer = 0;
    }
  }

  function finishClose() {
    clearPending();
    closing = false;
    details.classList.remove('is-open');
    details.removeAttribute('open');
    summary.setAttribute('aria-expanded', 'false');
  }

  function open({ instant = false } = {}) {
    clearExpandTimer();
    clearPending();
    closing = false;
    details.setAttribute('open', '');
    summary.setAttribute('aria-expanded', 'true');
    if (instant || reducedMotion.matches) {
      details.classList.add('is-open');
      return;
    }
    void panel.offsetHeight;
    openRaf = requestAnimationFrame(() => {
      openRaf = 0;
      if (!closing) details.classList.add('is-open');
    });
  }

  function close({ instant = false } = {}) {
    clearExpandTimer();
    if (!details.hasAttribute('open') && !closing) return;
    clearPending();
    if (instant || reducedMotion.matches || !details.classList.contains('is-open')) {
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
    closeTimer = setTimeout(finishClose, 320);
  }

  function scheduleMobileExpand() {
    clearExpandTimer();
    if (!mobile.matches || userInteracted) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    expandTimer = setTimeout(() => {
      expandTimer = 0;
      if (mobile.matches && !userInteracted && (typeof document === 'undefined' || !document.hidden)) {
        open();
      }
    }, mobileExpandDelay);
  }

  details.setAttribute('data-chat-ready', '');
  if (mobile.matches) {
    finishClose();
    scheduleMobileExpand();
  } else {
    open({ instant: true });
  }

  summary.addEventListener('click', event => {
    event.preventDefault();
    userInteracted = true;
    clearExpandTimer();
    if (details.hasAttribute('open') && !closing) close();
    else open();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && details.hasAttribute('open') && !closing) {
        userInteracted = true;
        close();
        if (typeof summary.focus === 'function') summary.focus();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && mobile.matches && !userInteracted && !details.hasAttribute('open')) {
        scheduleMobileExpand();
      }
    });
  }

  mobile.addEventListener('change', event => {
    if (userInteracted) return;
    if (event.matches) {
      finishClose();
      scheduleMobileExpand();
    } else {
      clearExpandTimer();
      open({ instant: true });
    }
  });

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches && closing) finishClose();
  });

  return { open, close, finishClose };
}

if (typeof document !== 'undefined') {
  for (const widget of document.querySelectorAll('.chat-widget')) initChatWidget(widget);
}
