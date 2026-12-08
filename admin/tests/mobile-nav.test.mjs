import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { renderSite } from '../server/content.mjs';

const script = await readFile(new URL('../site/assets/js/mobile-nav.js', import.meta.url), 'utf8');

function setup({ reduced = false } = {}) {
  let nextTimer = 1;
  let nextFrame = 1;
  const timers = new Map();
  const frames = new Map();

  const makeNode = () => {
    const events = new Map();
    const classes = new Set();
    const attributes = new Map();
    return {
      events,
      classes,
      attributes,
      offsetHeight: 200,
      addEventListener(name, fn) {
        const list = events.get(name) || [];
        list.push(fn);
        events.set(name, list);
      },
      removeEventListener(name, fn) {
        events.set(name, (events.get(name) || []).filter(item => item !== fn));
      },
      emit(name, event = {}) {
        for (const fn of [...(events.get(name) || [])]) fn(event);
      },
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name),
      },
      setAttribute: (key, value) => attributes.set(key, String(value)),
      removeAttribute: key => attributes.delete(key),
      hasAttribute: key => attributes.has(key),
    };
  };

  const details = makeNode();
  const summary = makeNode();
  const panel = makeNode();
  const link = makeNode();
  let focused = false;
  summary.focus = () => { focused = true; };
  link.closest = selector => (selector === 'a' ? link : null);
  details.querySelector = selector => (selector === 'summary' ? summary : selector === '.mobile-navigation-links' ? panel : null);
  details.contains = target => target === details || target === summary || target === panel || target === link;

  const document = {
    ...makeNode(),
    querySelectorAll: selector => (selector === '.mobile-navigation' ? [details] : []),
  };

  const context = {
    document,
    matchMedia: query => ({ matches: query.includes('reduced-motion') ? reduced : false, addEventListener() {} }),
    setTimeout: (fn, delay) => {
      const id = nextTimer++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame: fn => {
      const id = nextFrame++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame: id => frames.delete(id),
  };

  vm.createContext(context);
  vm.runInContext(script, context);

  const flushFrames = () => {
    for (const [id, fn] of [...frames.entries()]) {
      frames.delete(id);
      fn();
    }
  };

  return {
    details,
    summary,
    panel,
    link,
    document,
    timers,
    frames,
    flushFrames,
    isSummaryFocused: () => focused,
  };
}

test('mobile navigation animates opening on next frame and closing on transitionend', () => {
  const s = setup();
  assert.equal(s.details.hasAttribute('data-mobile-nav-ready'), true);

  let prevented = false;
  s.summary.emit('click', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(s.details.hasAttribute('open'), true);
  assert.equal(s.details.classes.has('is-open'), false);
  assert.equal(s.summary.attributes.get('aria-expanded'), 'true');

  s.flushFrames();
  assert.equal(s.details.classes.has('is-open'), true);

  s.summary.emit('click', { preventDefault() {} });
  assert.equal(s.details.classes.has('is-open'), false);
  assert.equal(s.details.hasAttribute('open'), true);
  assert.equal(s.summary.attributes.get('aria-expanded'), 'false');

  s.panel.emit('transitionend', { target: s.panel, propertyName: 'transform' });
  assert.equal(s.details.hasAttribute('open'), false);
});

test('re-opening mid-close cancels pending close and keeps drawer open', () => {
  const s = setup();
  s.summary.emit('click', { preventDefault() {} });
  s.flushFrames();
  s.summary.emit('click', { preventDefault() {} });
  assert.equal(s.details.hasAttribute('open'), true);
  assert.equal(s.details.classes.has('is-open'), false);
  assert.equal(s.timers.size, 1);

  s.summary.emit('click', { preventDefault() {} });
  assert.equal(s.timers.size, 0);
  s.flushFrames();
  assert.equal(s.details.hasAttribute('open'), true);
  assert.equal(s.details.classes.has('is-open'), true);
});

test('link click, outside click, and Escape close the drawer', () => {
  const s = setup();
  s.summary.emit('click', { preventDefault() {} });
  s.flushFrames();
  s.panel.emit('click', { target: s.link });
  assert.equal(s.details.classes.has('is-open'), false);
  s.panel.emit('transitionend', { target: s.panel, propertyName: 'opacity' });
  assert.equal(s.details.hasAttribute('open'), false);

  s.summary.emit('click', { preventDefault() {} });
  s.flushFrames();
  s.document.emit('click', { target: {} });
  assert.equal(s.details.classes.has('is-open'), false);
  const [id, timer] = [...s.timers.entries()][0];
  s.timers.delete(id);
  timer.fn();
  assert.equal(s.details.hasAttribute('open'), false);

  s.summary.emit('click', { preventDefault() {} });
  s.flushFrames();
  s.document.emit('keydown', { key: 'Escape' });
  assert.equal(s.details.classes.has('is-open'), false);
  assert.equal(s.isSummaryFocused(), true);
});

test('reduced-motion preference opens and closes synchronously', () => {
  const s = setup({ reduced: true });
  s.summary.emit('click', { preventDefault() {} });
  assert.equal(s.details.hasAttribute('open'), true);
  assert.equal(s.details.classes.has('is-open'), true);
  s.summary.emit('click', { preventDefault() {} });
  assert.equal(s.details.hasAttribute('open'), false);
  assert.equal(s.details.classes.has('is-open'), false);
});

test('rendered HTML includes deferred mobile-nav script', async () => {
  const data = JSON.parse(await readFile(new URL('../site/content/site.json', import.meta.url), 'utf8'));
  const template = await readFile(new URL('../site/templates/home.html', import.meta.url), 'utf8');
  const html = renderSite(template, data);
  assert.match(html, /<script defer src="assets\/js\/mobile-nav\.js"><\/script>/);
});
