import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, walk, stripComments } from './repo-kit.js';

const SCHEME = ['http', 'https'].map((s) => `${s}://`);

const pages = readdirSync(root).filter((n) => n.endsWith('.html')).map((n) => join(root, n));
const checked = [...walk(join(root, 'src')), ...walk(join(root, 'test')), ...pages];

test('every file in src, test and the root html pages is under 200 lines', () => {
  assert.ok(pages.length >= 1, 'index.html exists');
  for (const f of checked) {
    const lines = readFileSync(f, 'utf8').split('\n').length;
    assert.ok(lines < 200, `${f} has ${lines} lines`);
  }
});

// Real uses of the browser or of ambient randomness and time: `window.x`, `document[x]`, Math.random,
// Date.now. The bare words, and any identifier that merely contains them, are fine.
const BANNED = [/\bwindow\s*[.[]/, /\bdocument\s*[.[]/, /Math\s*\.\s*random/, /Date\s*\.\s*now/];
const impureUses = (text) => BANNED.filter((re) => re.test(stripComments(text))).map(String);

test('src/core and src/fx stay pure: no window, document, Math.random or Date.now', () => {
  for (const dir of ['core', 'fx']) {
    for (const f of walk(join(root, 'src', dir))) {
      assert.deepEqual(impureUses(readFileSync(f, 'utf8')), [], `${f} touches the browser or ambient state`);
    }
  }
});

test('the purity check flags real uses and lets prose and identifiers through', () => {
  const clean = [
    '// the window around the peak, not window.foo',
    '/* document.title and Math.random() in a block comment,\n   Date.now() too */ const a = 1;',
    'const windows = pick(windowsOf(events)); const documents = []; const mywindow = 1;',
    'const s = "a // b"; const t = 1; // trailing window.foo',
  ];
  for (const text of clean) assert.deepEqual(impureUses(text), [], text);
  const dirty = ['window.foo()', 'const w = window ["x"]', 'document.getElementById(1)', 'x = Math.random()',
    'x = Date.now()', 'const s = "//"; window.foo()', 'x = 1 // fine\nwindow.foo()'];
  for (const text of dirty) assert.notDeepEqual(impureUses(text), [], text);
});

// index.html may name its own public address in metadata the browser never fetches: name/property
// <meta> tags, rel="canonical" and the JSON-LD block (as Barrage). src may name a page a click opens, as
// the address literal given to dom.js's link() (the credit, the privacy note). Any other external URL is a request.
const INERT = [
  /<meta (?:name|property)="[^"]*" content="[^"]*">/g,
  /<link rel="canonical" href="[^"]*">/g,
  /<a href="[^"]*">/g, // a link a click opens: the author's link in the about text
  /<script type="application\/ld\+json">[\s\S]*?<\/script>/g,
];
const LINKS = /\blink\([^,()]*,\s*'[^']*'/g;
const externalUrls = (text, html) => {
  const live = html ? INERT.reduce((t, re) => t.replace(re, ''), text) : text.replace(LINKS, '');
  return SCHEME.filter((s) => live.includes(s));
};

test('index.html and src contain no external URLs', () => {
  const files = [...walk(join(root, 'src')), join(root, 'index.html')];
  for (const f of files) assert.deepEqual(externalUrls(readFileSync(f, 'utf8'), f.endsWith('.html')), [], f);
});

test('the URL check lets head metadata through and still flags anything the browser would fetch', () => {
  const inert = ['<meta property="og:image" content="https://x.dk/og.png">', '<link rel="canonical" href="https://x.dk/">',
    '<script type="application/ld+json">{ "url": "https://x.dk/" }</script>', '<a href="https://x.dk/">X</a>'];
  for (const html of inert) assert.deepEqual(externalUrls(html, true), [], html);
  const live = ['<script src="https://x.dk/a.js"></script>', '<link rel="stylesheet" href="https://x.dk/a.css">',
    '<link rel="icon" href="http://x.dk/f.svg">', '<meta http-equiv="refresh" content="0;url=https://x.dk/">',
    '<img src="https://x.dk/a.png">', '<meta name="a" content="b"><script>fetch("https://x.dk/")</script>'];
  for (const html of live) assert.notDeepEqual(externalUrls(html, true), [], html);
  assert.notDeepEqual(externalUrls('// <meta name="a" content="https://x.dk/">', false), [], 'src gets no pass');
  assert.deepEqual(externalUrls("link('credit', 'https://x.dk', 'X')", false), [], 'a link a click opens');
  for (const src of ["fetch('https://x.dk/')", "img.src = 'https://x.dk/a.png'", "link(fetch('https://x.dk/'))", "unlink(a, 'https://x.dk')"]) {
    assert.notDeepEqual(externalUrls(src, false), [], src);
  }
});

// The code never holds a Persian word: tests take theirs from PACK or write them as \u escapes.
test('no file in src or test outside src/data/pack.js contains Arabic-script characters', () => {
  const pack = join(root, 'src', 'data', 'pack.js');
  for (const f of [...walk(join(root, 'src')), ...walk(join(root, 'test'))]) {
    if (f !== pack) assert.doesNotMatch(readFileSync(f, 'utf8'), /[\u0600-\u06FF]/, f);
  }
});

// The thin-page fix: index.html carries a static about text a search engine can read without JavaScript,
// with the author's link, and about.css takes it away while a level plays.
test('index.html has 150 to 300 words of static about text that links to cocode.dk and hides while playing', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const about = html.match(/<section class="about"[\s\S]*?<\/section>/)?.[0] ?? '';
  const words = about.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;
  assert.ok(words >= 150 && words <= 300, `${words} words in the about text`);
  assert.ok(about.includes('<a href="https://cocode.dk/">'), 'the author link');
  assert.match(readFileSync(join(root, 'src', 'ui', 'css', 'about.css'), 'utf8'), /body\.playing \.about \{ display: none; \}/);
});
