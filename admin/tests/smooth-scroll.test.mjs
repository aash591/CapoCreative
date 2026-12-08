import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { renderSite } from '../server/content.mjs';

const script = await readFile(new URL('../site/assets/js/smooth-scroll.js', import.meta.url), 'utf8');

function setup({ reduced = false, scrollHeight = 4000, innerHeight = 800, initialY = 0 } = {}) {
  let nextFrame = 1;
  const frames = new Map();
  const makeEmitter = () => {
    const listeners = new Map();
    return {
      listeners,
      addEventListener(name, fn) {
        const list = listeners.get(name) || [];
        list.push(fn);
        listeners.set(name, list);
      },
      emit(name, event = {}) {
        for (const fn of listeners.get(name) || []) fn(event);
      },
    };
  };

  const makeLink = href => {
    const classes = new Set();
    const underlineClasses = new Set();
    const underline = { classList: { toggle: (name, force) => (force ? underlineClasses.add(name) : underlineClasses.delete(name)) } };
    return {
      classes,
      underlineClasses,
      getAttribute: key => (key === 'href' ? href : null),
      classList: { toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)) },
      querySelector: selector => (selector === '.navbar-menu-link-underline' ? underline : null),
      closest: selector => (selector === 'a[href^="#"]' ? { getAttribute: k => (k === 'href' ? href : null) } : null),
    };
  };

  const navLinks = [makeLink('#home'), makeLink('#about'), makeLink('#services')];
  const sections = {
    home: { getBoundingClientRect: () => ({ top: 0 - window.scrollY }), scrollMarginTop: '0px' },
    about: { getBoundingClientRect: () => ({ top: 1000 - window.scrollY }), scrollMarginTop: '110px' },
    services: { getBoundingClientRect: () => ({ top: 2000 - window.scrollY }), scrollMarginTop: '110px' },
  };
  const mobileNav = { open: true, removeAttribute(name) { if (name === 'open') this.open = false; } };
  const docEl = { scrollHeight, style: { scrollBehavior: '' } };
  const window = {
    ...makeEmitter(),
    innerHeight,
    scrollY: initialY,
    location: { hash: '' },
    moves: [],
    scrollTo(arg1, arg2) {
      const top = typeof arg1 === 'object' ? arg1.top : arg2;
      this.moves.push(arg1);
      this.scrollY = top;
    },
  };
  const historyCalls = [];
  const document = {
    ...makeEmitter(),
    hidden: false,
    documentElement: docEl,
    body: {},
    getElementById: id => sections[id] || null,
    querySelector: selector => (selector === '.mobile-navigation[open]' && mobileNav.open ? mobileNav : null),
    querySelectorAll: selector => (selector === '.navbar-menu-link[href^="#"]' ? navLinks : []),
  };

  const context = {
    window,
    document,
    history: { pushState: (...args) => historyCalls.push(args) },
    getComputedStyle: el => ({ scrollMarginTop: el.scrollMarginTop || '0px', overflowY: 'visible' }),
    matchMedia: query => ({ matches: query.includes('reduced-motion') ? reduced : false, addEventListener() {} }),
    requestAnimationFrame: fn => {
      const id = nextFrame++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame: id => frames.delete(id),
    Math,
    parseFloat,
  };

  vm.createContext(context);
  vm.runInContext(script, context);

  const flushFrames = (steps = 40, stepMs = 16) => {
    let t = stepMs;
    for (let i = 0; i < steps && frames.size > 0; i++, t += stepMs) {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn(t);
    }
  };

  return { window, document, frames, flushFrames, mobileNav, historyCalls, navLinks, sections };
}

test('wheel scrolling eases smoothly toward the target and stops cleanly', () => {
  const s = setup();
  let prevented = false;
  s.window.emit('wheel', { deltaY: 200, deltaX: 0, deltaMode: 0, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(s.frames.size > 0, true);
  s.flushFrames(1, 16);
  assert.ok(s.window.scrollY > 0 && s.window.scrollY < 200);
  s.flushFrames(80, 16);
  assert.equal(s.window.scrollY, 200);
  assert.equal(s.frames.size, 0);
});

test('reduced-motion preference disables wheel interception and jumps anchors directly', () => {
  const s = setup({ reduced: true });
  let prevented = false;
  s.window.emit('wheel', { deltaY: 200, deltaX: 0, deltaMode: 0, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(s.window.scrollY, 0);

  let anchorPrevented = false;
  s.document.emit('click', { button: 0, target: s.navLinks[1], preventDefault: () => { anchorPrevented = true; } });
  assert.equal(anchorPrevented, true);
  assert.equal(s.window.scrollY, 890);
});

test('anchor clicks scroll smoothly with scroll-margin-top, close mobile menu, and update active nav', () => {
  const s = setup();
  let prevented = false;
  s.document.emit('click', { button: 0, target: s.navLinks[1], preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(s.mobileNav.open, false);
  assert.deepEqual(s.historyCalls, [[null, '', '#about']]);
  s.flushFrames(80, 16);
  assert.equal(s.window.scrollY, 890);
  s.window.emit('scroll');
  s.flushFrames(2, 16);
  assert.equal(s.navLinks[1].classes.has('is-active'), true);
  assert.equal(s.navLinks[0].classes.has('is-active'), false);
});

test('external scroll jumps cancel active wheel animation and sync state', () => {
  const s = setup();
  s.window.emit('wheel', { deltaY: 400, deltaX: 0, deltaMode: 0, preventDefault() {} });
  s.flushFrames(1, 16);
  assert.ok(s.frames.size > 0);
  s.window.scrollY = 2500;
  s.window.emit('scroll');
  s.flushFrames(1, 16);
  assert.equal(s.window.scrollY, 2500);
  assert.equal(s.frames.size, 0);
  s.window.emit('wheel', { deltaY: 100, deltaX: 0, deltaMode: 0, preventDefault() {} });
  s.flushFrames(80, 16);
  assert.equal(s.window.scrollY, 2600);
});

test('rendered HTML includes deferred smooth-scroll script', async () => {
  const data = JSON.parse(await readFile(new URL('../site/content/site.json', import.meta.url), 'utf8'));
  const template = await readFile(new URL('../site/templates/home.html', import.meta.url), 'utf8');
  const html = renderSite(template, data);
  assert.match(html, /<script defer src="assets\/js\/smooth-scroll\.js"><\/script>/);
});
