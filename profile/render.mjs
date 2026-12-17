// Draws every card (light + dark) into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as si from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const cfg = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const cardsDir = path.join(here, 'cards');
await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });

// ---------- fonts ----------
const fontFile = (w) => path.join(root, 'node_modules/@fontsource/jetbrains-mono/files', `jetbrains-mono-latin-${w}-normal.woff`);
const fontSrc = { 400: await readFile(fontFile(400)), 600: await readFile(fontFile(600)) };
const subsetCache = new Map();
async function fontFace(weight, chars) {
  const text = [...new Set(chars + ' ')].sort().join('');
  const key = weight + text;
  if (!subsetCache.has(key)) {
    const buf = await subsetFont(fontSrc[weight], text, { targetFormat: 'woff2' });
    subsetCache.set(key, `@font-face{font-family:'JBM';font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`);
  }
  return subsetCache.get(key);
}

// ---------- data (real or sample) ----------
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const dataPath = path.join(here, 'data', 'github.json');
let data, sample = false;
if (existsSync(dataPath)) data = JSON.parse(await readFile(dataPath, 'utf8'));
else {
  sample = true;
  const r = rng(7), cal = [];
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 52 * 7 - end.getUTCDay());
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const wk = d.getUTCDay(); const v = r();
    cal.push({ date: d.toISOString().slice(0, 10), count: v < 0.42 ? 0 : v < 0.72 ? 1 + Math.floor(r() * 3) : v < 0.9 ? 4 + Math.floor(r() * 4) : 8 + Math.floor(r() * 8) });
    if (wk === 9) break;
  }
  data = { commits: 412, prs: 23, issues: 9, stars: 6, repos: 12, total: cal.reduce((s, d) => s + d.count, 0), calendar: cal,
    languages: [{ name: 'JavaScript', size: 46 }, { name: 'C#', size: 24 }, { name: 'Python', size: 14 }, { name: 'HTML', size: 9 }, { name: 'CSS', size: 7 }] };
}

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function shades(levels, n) { // interpolate the 5 stops into n shades
  return Array.from({ length: n }, (_, i) => {
    const p = (i / (n - 1)) * (levels.length - 1), a = Math.floor(p), b = Math.min(levels.length - 1, a + 1), t = p - a;
    const A = hex(levels[a]), B = hex(levels[b]);
    return toHex(A.map((v, k) => v + (B[k] - v) * t));
  });
}

// Animation registry: every card loops on one shared clock; bucketed keyframes carry each element's delay.
class Anim {
  constructor(T) { this.T = T; this.sw = { lo: "#000", hi: "#fff" }; this.used = new Map(); }
  c(kind, delay) {
    const pct = Math.min(80, Math.round((Math.round(delay * 4) / 4 / this.T) * 1000) / 10);
    const name = `${kind}${String(pct).replace('.', '_')}`;
    this.used.set(name, { kind, pct });
    return name;
  }
  css() {
    const hide = { pop: 'opacity:0;transform:scale(.3)', fade: 'opacity:0', drop: 'opacity:0;transform:translateY(-46px)', flip: 'opacity:0;transform:scaleX(0)', grow: 'opacity:0;transform:scaleY(0)', slide: 'opacity:0;transform:translateX(-18px)' };
    const show = 'opacity:1;transform:none';
    let out = '';
    for (const [name, { kind, pct }] of this.used) {
      const T = this.T;
      out += `.${name}{animation:${name} ${T}s ease-out infinite}`;
      if (kind === 'sweep') {
        out += `@keyframes ${name}{0%,${pct}%{fill:${this.sw.lo}}${(pct + 2.5).toFixed(1)}%{fill:${this.sw.hi}}${(pct + 7).toFixed(1)}%,100%{fill:${this.sw.lo}}}`;
        continue;
      }
      const mid = kind === 'pop' ? `${(pct + 2.5).toFixed(1)}%{opacity:1;transform:scale(1.18)}` : '';
      out += `@keyframes ${name}{0%,${pct}%{${hide[kind]}}${mid}${(pct + 4.5).toFixed(1)}%,92%{${show}}96%,100%{${hide[kind]}}}`;
    }
    return out;
  }
}

function shell({ w, h, title, desc, pal, anim, chars, body, css = '', ox = 0, canvas = w }) {
  return async () => {
    const faces = (await fontFace(400, chars.r)) + (await fontFace(600, chars.b));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${h}" viewBox="0 0 ${canvas} ${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title><desc>${esc(desc)}</desc>
<style>${faces}
text{font-family:'JBM',ui-monospace,monospace}
.a{transform-box:fill-box;transform-origin:center}.g{transform-box:fill-box;transform-origin:50% 0}
${css}${anim.css()}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>
<rect x="${ox + 0.5}" y=".5" width="${w - 1}" height="${h - 1}" rx="10" fill="${pal.card}" stroke="${pal.border}"/>
<g transform="translate(${ox} 0)">${body}</g>
</svg>`;
  };
}

// text builder that records the glyphs it needs
function textKit(pal) {
  const chars = { r: '', b: '' };
  const t = (x, y, s, { size = 16, fill = pal.text, bold = false, anchor = 'start', cls = '' } = {}) => {
    chars[bold ? 'b' : 'r'] += s;
    return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="600"' : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}>${esc(s)}</text>`;
  };
  // typed text: one <text> per character so it can appear letter by letter (monospace advance = 0.6em)
  const typed = (x, y, s, anim, delay, step, opts = {}) => {
    const size = opts.size ?? 16; let out = '';
    [...s].forEach((ch, i) => { if (ch !== ' ') out += t(x + i * size * 0.6, y, ch, { ...opts, cls: anim.c('fade', delay + i * step) }); else chars.r += ' '; });
    return out;
  };
  return { chars, t, typed };
}

// ---------- icons ----------
const lineIcons = {
  windows: '<path d="M3 5l8-1v7H3zM13 3.8L21 2.5V11h-8zM3 13h8v7l-8-1zM13 13h8v8.5l-8-1.3z" fill="currentColor" stroke="none"/>',
  vscode: '<path d="M16 3l5 2v14l-5 2L7 13l-4 3V8l4 3z"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 10v7M8 7v.01M12 17v-7M12 13c0-4 5-4 5 0v4"/>',
  csharp: '<path d="M10 6a6 6 0 100 12M14 10h6M14 14h6M16 8v8M19 8v8"/>',
  openai: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><circle cx="12" cy="12" r="3"/>',
  sql: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  generic: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
};
const siKey = { JavaScript: 'Javascript', HTML5: 'Html5', CSS: 'Css', Python: 'Python', FastAPI: 'Fastapi', 'Node.js': 'Nodedotjs', 'Claude Code': 'Claude', instagram: 'Instagram', Git: 'Git', GitHub: 'Github', Linux: 'Linux', telegram: 'Telegram', github: 'Github', gmail: 'Gmail' };
const fallbackKey = { 'C#': 'csharp', SQL: 'sql', OpenAI: 'openai', Windows: 'windows', 'VS Code': 'vscode', linkedin: 'linkedin' };
const missingIcons = new Set();
function icon(name, x, y, size, color) {
  const s = size / 24;
  const brand = si['si' + (siKey[name] ?? '')];
  if (brand) return `<g transform="translate(${x} ${y}) scale(${s})"><path d="${brand.path}" fill="${color}"/></g>`;
  const k = fallbackKey[name] ?? 'generic';
  missingIcons.add(name);
  return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter" color="${color}">${lineIcons[k]}</g>`;
}

// ---------- 5x7 pixel font ----------
const FONT = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.###.'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '##..#', '##..#', '#.#.#', '#..##', '#..##', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
};
function nameCells(name) {
  const cells = []; let col = 0;
  for (const ch of name.toUpperCase().slice(0, 8)) {
    const g = FONT[ch];
    if (!g) { col += 3; continue; }
    g.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') cells.push([col + x, y]); }));
    col += 6;
  }
  return { cells, cols: col - 1 };
}

// ---------- photo -> 40x40 grid of 7 shades ----------
async function photoGrid() {
  const p = cfg.photo, c = p.crop;
  const file = path.join(root, p.file);
  if (!existsSync(file)) return null;
  const meta = await sharp(file).metadata();
  const size = Math.min(c.size, meta.width, meta.height);
  const { data: px } = await sharp(file).extract({ left: Math.min(c.left, meta.width - size), top: Math.min(c.top, meta.height - size), width: size, height: size })
    .greyscale().resize(40, 40, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  const v = [...px].sort((a, b) => a - b), lo = v[Math.floor(v.length * 0.04)], hi = v[Math.floor(v.length * 0.97)];
  return Array.from({ length: 1600 }, (_, i) => clamp((px[i] - lo) / Math.max(1, hi - lo), 0, 1)); // 0 dark .. 1 bright
}
const photoLum = await photoGrid();

// ---------- streak ----------
function streaks(cal) {
  let best = { len: 0, s: 0, e: -1 }, cur = 0, curStart = 0;
  cal.forEach((d, i) => {
    if (d.count > 0) { if (cur === 0) curStart = i; cur++; if (cur > best.len) best = { len: cur, s: curStart, e: i }; } else cur = 0;
  });
  let cs = 0, i = cal.length - 1;
  if (i >= 0 && cal[i].count === 0) i--; // today may still be empty
  const end = i; while (i >= 0 && cal[i].count > 0) { cs++; i--; }
  return { best, current: { len: cs, s: i + 1, e: end } };
}
const fmtDate = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const hash7 = (s) => createHash('sha1').update(s).digest('hex').slice(0, 7);
const wrap = (s, n) => { const out = []; let line = ''; for (const w of s.split(' ')) { if ((line + ' ' + w).trim().length > n) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); } if (line) out.push(line); return out; };

// ---------- the nine cards ----------
const SAMPLE = 'Sample data';
function levelCss(pal) {
  const l = pal.levels, s7 = shades(l, 7);
  return { l, s7, css: l.map((c, i) => `.l${i}{fill:${c}}`).join('') + s7.map((c, i) => `.s${i}{fill:${c}}`).join('') };
}

function header(pal) {
  const W = 1280, H = 420, A = new Anim(14), { chars, t } = textKit(pal), { l, s7, css } = levelCss(pal);
  const dark = pal.card[1] < '5';
  A.sw = { lo: l[4], hi: dark ? "#FFD0D1" : "#F08A80" };
  let body = '';
  // photo
  if (photoLum) {
    const pitch = 8, ox = 48, oy = 52;
    for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++) {
      const lum = photoLum[j * 40 + i], idx = clamp(Math.round((dark ? lum : 1 - lum) * 6), 0, 6);
      body += `<rect x="${ox + i * pitch}" y="${oy + j * pitch}" width="6" height="6" rx="1.2" class="s${idx} a ${A.c('pop', (i + j) * 0.025)}"/>`;
    }
  }
  // name grid
  const cols = 47, rows = 15, pitch = 16, gx = 480, gy = 40, r = rng(11);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const v = r(), lv = v < 0.55 ? 0 : v < 0.8 ? 1 : v < 0.95 ? 2 : 3;
    body += `<rect x="${gx + x * pitch}" y="${gy + y * pitch}" width="12" height="12" rx="2" class="l${lv} a ${A.c('pop', 0.2 + (x + y) * 0.02)}"/>`;
  }
  const { cells, cols: nc } = nameCells(cfg.name), off = Math.floor((cols - nc) / 2), top = 4;
  for (const [cx, cy] of cells) {
    const x = gx + (off + cx) * pitch, y = gy + (top + cy) * pitch;
    body += `<g class="a ${A.c('fade', 1.7 + cx * 0.04)}"><rect x="${x}" y="${y}" width="12" height="12" rx="2" class="nm ${A.c('sweep', 3.4 + cx * 0.035)}"/></g>`;
  }
  const cxm = gx + (cols * pitch) / 2 - 2;
  body += t(cxm, 324, cfg.role, { size: 28, bold: true, anchor: 'middle', cls: A.c("fade", 3) });
  body += t(cxm, 358, `// ${cfg.location}`, { size: 20, fill: pal.muted, anchor: 'middle', cls: A.c("fade", 3.3) });
  body += t(cxm, 392, `@${cfg.username}`, { size: 16, fill: l[3], anchor: 'middle', cls: A.c("fade", 3.6) });
  return shell({ w: W, h: H, title: `${cfg.name} — ${cfg.role}`, desc: `Profile header of ${cfg.username}: pixel-art portrait and the name ${cfg.name} lit up on a contribution grid.`, pal, anim: A, chars, body,
    css: css + `.nm{fill:${l[4]}}` });
}

function about(pal) {
  const W = 1280, A = new Anim(12), { chars, t, typed } = textKit(pal), { l, css } = levelCss(pal);
  const items = cfg.about, rowH = 56, y0 = 128, H = y0 + (items.length - 1) * rowH + 40;
  let body = '';
  body += t(36, 40, `~/${cfg.username} $ git log --graph`, { size: 20, fill: pal.muted });
  body += `<rect x="32" y="64" width="${W - 64}" height="1" fill="${pal.border}"/>`;
  body += `<rect x="64" y="${y0 - 36}" width="4" height="${(items.length - 1) * rowH + 36}" class="l2 g ${A.c('grow', 0.5)}" style="animation-duration:3.2s"/>`;
  items.forEach((it, i) => {
    const y = y0 + i * rowH, d = 0.5 + i * 0.8, head = i === 0;
    body += `<rect x="58" y="${y - 16}" width="16" height="16" rx="3" class="${head ? 'l4' : 'l3'} a ${A.c('pop', d)}"/>`;
    let x = 100;
    body += t(x, y, hash7(it.message), { size: 20, fill: l[3], bold: true, cls: A.c('slide', d + 0.15) }); x += 8 * 12;
    if (head) { body += `<rect x="${x - 6}" y="${y - 20}" width="${15 * 12 + 12}" height="30" rx="4" fill="${pal.border}" class="${A.c('fade', d + 0.2)}"/>` + t(x, y, '(HEAD -> main)', { size: 20, fill: l[3], bold: true, cls: A.c('fade', d + 0.2) }); x += 15 * 12 + 24; }
    body += t(x, y, it.message, { size: 20, cls: A.c('slide', d + 0.3) });
    body += t(W - 40, y, it.date, { size: 20, fill: pal.muted, anchor: 'end', cls: A.c('fade', d + 0.4) });
  });
  return shell({ w: W, h: H, title: 'About', desc: 'git log --graph of what I am building, learning and have shipped.', pal, anim: A, chars, body, css });
}

function stack(pal) {
  const W = 1280, A = new Anim(12), { chars, t } = textKit(pal), { l, css } = levelCss(pal);
  const items = cfg.stack.slice(0, 16), tw = 144, th = 112, gap = 8, per = 8, y0 = 88, rows = Math.ceil(items.length / per), H = y0 + rows * (th + gap) + 16;
  let body = t(36, 48, '$ ls stack/', { size: 24, bold: true }) + t(W - 36, 48, `${items.length} tools`, { size: 16, fill: pal.muted, anchor: 'end' });
  items.forEach((name, i) => {
    const r = Math.floor(i / per), inRow = Math.min(per, items.length - r * per), c = i % per;
    const x = 36 + c * (tw + gap) + ((per - inRow) * (tw + gap)) / 2, y = y0 + r * (th + gap);
    body += `<g class="a ${A.c('flip', 0.2 + i * 0.22)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="6" class="l0"/><rect x="${x + 0.5}" y="${y + 0.5}" width="${tw - 1}" height="${th - 1}" rx="6" fill="none" stroke="${pal.border}"/>`
      + icon(name, x + tw / 2 - 20, y + 20, 40, pal.text) + t(x + tw / 2, y + 92, name, { size: 20, anchor: 'middle', bold: true }) + '</g>';
  });
  return shell({ w: W, h: H, title: 'Stack', desc: `Tools I use: ${items.join(', ')}.`, pal, anim: A, chars, body, css });
}

function stats(pal, ox = 0) {
  const W = 636, H = 420, A = new Anim(11), { chars, t } = textKit(pal), { l, css } = levelCss(pal);
  const cols = [['commits', data.commits], ['PRs', data.prs], ['issues', data.issues], ['stars', data.stars], ['repos', data.repos]];
  let body = t(32, 48, '$ git shortlog', { size: 24, bold: true });
  if (sample) body += t(W - 32, 48, SAMPLE, { size: 16, fill: pal.muted, anchor: 'end' });
  const bh = 20, bw = 64, base = 340, colW = (W - 64) / 5, lead = cols.reduce((m, c, i) => (c[1] > cols[m][1] ? i : m), 0);
  cols.forEach(([label, v], ci) => {
    const n = v > 0 ? clamp(Math.ceil(Math.log2(v + 1)) + 1, 1, 11) : 0, x = 32 + ci * colW + (colW - bw) / 2;
    for (let k = 0; k < n; k++) body += `<rect x="${x}" y="${base - (k + 1) * (bh + 4)}" width="${bw}" height="${bh}" rx="3" ${ci === lead ? `class="l3 ` : `fill="${pal.muted}" fill-opacity=".35" class="`}${A.c('drop', 0.3 + ci * 0.35 + k * 0.1)}"/>`;
    body += t(x + bw / 2, base - n * (bh + 4) - 12, String(v), { size: 28, bold: true, anchor: 'middle', cls: A.c('fade', 0.3 + ci * 0.35 + n * 0.1 + 0.2) });
    body += t(x + bw / 2, base + 32, label, { size: 20, fill: pal.muted, anchor: 'middle', cls: A.c('fade', 0.6 + ci * 0.2) });
  });
  body += t(32, H - 16, 'commits: last 12 months · others: all time · log scale', { size: 16, fill: pal.muted });
  return shell({ w: W, h: H, ox, canvas: 640, title: 'Stats', desc: `Commits ${data.commits}, pull requests ${data.prs}, issues ${data.issues}, stars ${data.stars}, repositories ${data.repos}.`, pal, anim: A, chars, body, css });
}

function languages(pal, ox = 0) {
  const W = 636, H = 420, A = new Anim(12), { chars, t } = textKit(pal), { l, css } = levelCss(pal);
  const total = data.languages.reduce((s, x) => s + x.size, 0) || 1;
  let top = data.languages.slice(0, 4).map((x) => ({ name: x.name, pct: (x.size / total) * 100 }));
  const other = 100 - top.reduce((s, x) => s + x.pct, 0); if (other > 0.5) top.push({ name: 'Other', pct: other });
  const sq = top.map((x) => Math.floor(x.pct)); let rem = 100 - sq.reduce((a, b) => a + b, 0);
  top.map((x, i) => [x.pct - Math.floor(x.pct), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rem-- > 0) sq[i]++; });
  const colors = [l[3], mix(pal.muted, pal.card, 0), mix(pal.muted, pal.card, 0.4), mix(pal.muted, pal.card, 0.65), pal.border];
  let body = t(32, 48, '$ git lang --stat', { size: 24, bold: true });
  if (sample) body += t(W - 32, 48, SAMPLE, { size: 16, fill: pal.muted, anchor: 'end' });
  const owner = []; sq.forEach((n, i) => { for (let k = 0; k < n; k++) owner.push(i); });
  const p = 32, gx = 32, gy = 72;
  owner.forEach((o, i) => body += `<rect x="${gx + (i % 10) * p}" y="${gy + Math.floor(i / 10) * p}" width="28" height="28" rx="4" fill="${colors[o]}" class="a ${A.c('pop', 0.2 + i * 0.04)}"/>`);
  const lx = 384;
  top.forEach((x, i) => {
    const y = 112 + i * 56, d = 0.6 + i * 0.5;
    body += `<rect x="${lx}" y="${y - 14}" width="16" height="16" rx="3" fill="${colors[i]}" class="${A.c('fade', d)}"/>` + t(lx + 28, y, x.name, { size: 20, bold: true, cls: A.c('fade', d) }) + t(lx + 28, y + 24, `${x.pct.toFixed(1)}%`, { size: 16, fill: pal.muted, cls: A.c('fade', d) });
  });
  body += t(32, H - 16, '1 square = 1% of code', { size: 16, fill: pal.muted });
  return shell({ w: W, h: H, ox, canvas: 640, title: 'Languages', desc: 'Language share: ' + top.map((x) => `${x.name} ${x.pct.toFixed(0)}%`).join(', '), pal, anim: A, chars, body, css });
}

function streak(pal) {
  const W = 1280, H = 368, A = new Anim(14), { chars, t } = textKit(pal), { l, css } = levelCss(pal);
  const cal = data.calendar, { best, current } = streaks(cal), pitch = 16, gx = 40, gy = 136;
  let body = t(40, 48, '$ git streak', { size: 24, bold: true });
  if (sample) body += t(W - 40, 48, SAMPLE, { size: 16, fill: pal.muted, anchor: 'end' });
  const first = new Date(cal[0].date + 'T00:00:00Z').getUTCDay();
  const lvl = (c) => (c === 0 ? 0 : c < 3 ? 1 : c < 7 ? 2 : 3);
  const pos = (i) => { const k = i + first; return [gx + Math.floor(k / 7) * pitch, gy + (k % 7) * pitch]; };
  cal.forEach((d, i) => { const [x, y] = pos(i); body += `<rect x="${x}" y="${y}" width="12" height="12" rx="2" class="l${lvl(d.count)} a ${A.c('pop', 0.2 + Math.floor((i + first) / 7) * 0.02)}"/>`; });
  const step = Math.min(0.12, 3.6 / Math.max(1, best.len));
  for (let i = best.s; i <= best.e && best.len > 0; i++) { const [x, y] = pos(i); body += `<rect x="${x}" y="${y}" width="12" height="12" rx="2" class="l4 a ${A.c('pop', 1.8 + (i - best.s) * step)}"/>`; }
  const sx = 930;
  const stat = (y, label, val, sub, d) => t(sx, y, val, { size: 36, bold: true, fill: label === 'longest streak' ? l[3] : pal.text, cls: A.c('fade', d) }) + t(sx, y + 28, label, { size: 20, bold: true, cls: A.c('fade', d) }) + t(sx, y + 52, sub, { size: 16, fill: pal.muted, cls: A.c('fade', d) });
  body += stat(100, 'total contributions', String(data.total), `${fmtDate(cal[0].date)} – ${fmtDate(cal[cal.length - 1].date)}`, 1.2);
  body += stat(196, 'current streak', `${current.len} days`, current.len ? `${fmtDate(cal[current.s].date)} – ${fmtDate(cal[current.e].date)}` : 'no active streak', 1.6);
  body += stat(292, 'longest streak', `${best.len} days`, best.len ? `${fmtDate(cal[best.s].date)} – ${fmtDate(cal[best.e].date)}` : '–', 2);
  const H2 = H;
  return shell({ w: W, h: H2, title: 'Contribution streak', desc: `${data.total} contributions in the last year, current streak ${current.len} days, longest streak ${best.len} days.`, pal, anim: A, chars, body, css });
}

function projectsHead(pal) {
  const W = 1280, H = 96, A = new Anim(11), { chars, t, typed } = textKit(pal), { l, css } = levelCss(pal);
  let body = typed(40, 60, '$ ls ~/projects', A, 0.3, 0.07, { size: 28, bold: true }) + t(W - 40, 60, `${cfg.projects.length} repositories`, { size: 20, fill: pal.muted, anchor: 'end', cls: A.c('fade', 1.6) });
  return shell({ w: W, h: H, title: 'Projects', desc: 'Selected repositories.', pal, anim: A, chars, body, css });
}

function project(pal, p, idx, ox = 0) {
  const W = 636, H = 240, A = new Anim(11), { chars, t } = textKit(pal), { l, css } = levelCss(pal);
  const langColor = { JavaScript: l[3], 'C#': l[4], Python: l[2], HTML: l[1] }[p.language] ?? l[3];
  let body = t(32, 52, p.name, { size: 28, bold: true, cls: A.c('slide', 0.25) });
  wrap(p.description, 40).slice(0, 3).forEach((ln, i) => body += t(32, 92 + i * 28, ln, { size: 20, fill: pal.muted, cls: A.c('fade', 0.5 + i * 0.2) }));
  body += `<rect x="32" y="${H - 48}" width="12" height="12" rx="2" fill="${langColor}" class="a ${A.c('pop', 1.2)}"/>` + t(52, H - 36, p.language, { size: 20, bold: true, cls: A.c('fade', 1.2) });
  let x = 52 + p.language.length * 12 + 24;
  p.tags.slice(0, 3).forEach((g, i) => { const w = Math.ceil(g.length * 9.6) + 16; body += `<g class="${A.c('pop', 1.4 + i * 0.2)} a"><rect x="${x}" y="${H - 58}" width="${w}" height="30" rx="4" class="l0"/>` + t(x + 8, H - 36, g, { size: 16 }) + '</g>'; x += w + 8; });
  return shell({ w: W, h: H, ox, canvas: 640, title: `${p.name}: ${p.description}`, desc: `${p.name} (${p.language}); tags ${p.tags.join(', ')}.`, pal, anim: A, chars, body, css });
}

function linkBtn(pal, k, i) {
  const W = 314, H = 96, ox = 2 * i, A = new Anim(10), { chars, t } = textKit(pal), { l, css } = levelCss(pal);
  let body = `<g class="a ${A.c('pop', 0.2 + i * 0.25)}"><rect x="24" y="24" width="48" height="48" rx="6" class="l0"/>${icon(k.icon, 36, 36, 24, pal.text)}</g>`;
  body += t(88, 56, k.label, { size: 24, bold: true, cls: A.c('slide', 0.4 + i * 0.25) });
  return shell({ w: W, h: H, ox, canvas: 320, title: k.label, desc: `Link to ${k.label}.`, pal, anim: A, chars, body, css });
}

function footer(pal) {
  const W = 1280, H = 164, A = new Anim(12), { chars, t, typed } = textKit(pal), { l, css } = levelCss(pal);
  let body = typed(40, 60, '$ git push origin main', A, 0.2, 0.07, { size: 28, bold: true });
  const n = 48; body += t(40, 100, 'Writing objects:', { size: 20, fill: pal.muted, cls: A.c('fade', 1.8) });
  for (let i = 0; i < n; i++) body += `<rect x="${264 + i * 16}" y="${88}" width="12" height="12" rx="2" class="l${i < n - 1 ? 3 : 4} ${A.c('pop', 1.9 + i * 0.05)} a"/>`;
  body += t(40, 136, 'Everything up-to-date', { size: 24, bold: true, fill: l[3], cls: A.c('fade', 4.6) });
  return shell({ w: W, h: H, title: 'Footer', desc: 'git push origin main: everything up-to-date.', pal, anim: A, chars, body, css });
}

// ---------- build ----------
const jobs = [
  ['header', header, 'Header: pixel portrait and name on a contribution grid'],
  ['about', about, 'About: git log graph of what I am building and learning'],
  ['stack', stack, 'Tech stack tiles'],
  ['stats', (pal) => stats(pal, 0), 'GitHub stats as block towers'],
  ['languages', (pal) => languages(pal, 4), 'Language share grid'],
  ['streak', streak, 'Contribution graph and streaks'],
  ['projects', projectsHead, 'Projects heading'],
  ...cfg.projects.map((p, i) => [`project-${i + 1}`, (pal) => project(pal, p, i, i % 2 ? 4 : 0), `Project ${p.name}: ${p.description}`, p.url]),
  ...cfg.links.map((k, i) => [`link-${i + 1}`, (pal) => linkBtn(pal, k, i), `${k.label} link`, k.url]),
  ['footer', footer, 'Footer: git push origin main, everything up-to-date'],
];
const sizes = {};
for (const [name, fn, alt] of jobs) for (const mode of ['light', 'dark']) {
  const svg = await (await fn(cfg.colors[mode]))();
  await writeFile(path.join(cardsDir, `${name}-${mode}.svg`), svg);
  sizes[`${name}-${mode}`] = svg.length;
}

// ---------- README ----------
const pic = (name, alt, width, href) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${width}"></picture>`;
  return href ? `<a href="${esc(href)}">${img}</a>` : img;
};
const get = (n) => jobs.find((j) => j[0] === n);
const row = (names, width) => `<p align="center">${width === '100%' ? '' : '\n'}${names.map((n) => pic(n, get(n)[2], width, get(n)[3])).join('')}${width === '100%' ? '' : '\n'}</p>`;
const projNames = cfg.projects.map((_, i) => `project-${i + 1}`);
const linkNames = cfg.links.map((_, i) => `link-${i + 1}`);
const blocks = [
  [['header'], '100%'], [['about'], '100%'], [['stack'], '100%'], [['stats', 'languages'], '49.95%'], [['streak'], '100%'], [['projects'], '100%'],
  ...projNames.reduce((a, n, i) => (i % 2 ? a : [...a, [projNames.slice(i, i + 2), '49.95%']]), []), [linkNames, '24.95%'], [['footer'], '100%'],
];
const readme = blocks.map(([n, w]) => row(n, w)).join('\n\n') + '\n';
await writeFile(path.join(root, 'README.md'), readme);
await writeFile(path.join(cardsDir, 'manifest.json'), JSON.stringify(blocks.map(([n, w]) => ({ width: w, items: n.map((x) => ({ name: x, alt: get(x)[2], href: get(x)[3] ?? null })) })), null, 1));
console.log(`Rendered ${jobs.length * 2} cards${sample ? ' (sample data)' : ''}. Line-icon fallbacks: ${[...missingIcons].join(', ') || 'none'}`);
console.log(Object.entries(sizes).filter(([k]) => k.endsWith('dark')).map(([k, v]) => `${k} ${(v / 1024).toFixed(0)}KB`).join('  '));
