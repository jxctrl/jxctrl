// Checks that every card is well-formed XML and rasterises.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cards');
let bad = 0;
for (const f of (await readdir(dir)).filter((x) => x.endsWith('.svg'))) {
  const s = await readFile(path.join(dir, f), 'utf8');
  try {
    if (!s.startsWith('<svg') || !s.trimEnd().endsWith('</svg>')) throw new Error('bad root');
    if (/<script|onload=|href="http|url\(http/.test(s)) throw new Error('forbidden content');
    await sharp(Buffer.from(s)).resize({ width: 200 }).png().toBuffer();
  } catch (e) { bad++; console.error('INVALID', f, e.message); }
}
console.log(bad ? `${bad} invalid` : 'all SVGs valid');
process.exit(bad ? 1 : 0);
