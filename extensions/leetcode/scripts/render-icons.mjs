// Renders assets/icon.svg into src/icons/icon{16,32,48,128}.png using sharp
// from the workspace root. The 128px PNG preserves a 16px transparent safe area;
// 16px and 32px crop to the inner 96x96 tile so the room stays crisp in toolbars.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(path.join(root, 'assets/icon.svg'), 'utf8');
const out = path.join(root, 'src/icons');
await mkdir(out, { recursive: true });

const FULL_BLEED_MAX = 32;
const fullBleed = source.replace('viewBox="0 0 128 128"', 'viewBox="16 16 96 96"');
if (fullBleed === source) throw new Error('assets/icon.svg must keep viewBox="0 0 128 128".');

for (const size of [16, 32, 48, 128]) {
  const png = await sharp(Buffer.from(size <= FULL_BLEED_MAX ? fullBleed : source), {
    density: 384,
  })
    .resize(size, size)
    .png({ compressionLevel: 9, adaptiveFiltering: false })
    .toBuffer();
  await writeFile(path.join(out, `icon${size}.png`), png);
}
console.log(`Rendered ${path.relative(root, out)}/icon{16,32,48,128}.png from assets/icon.svg.`);
