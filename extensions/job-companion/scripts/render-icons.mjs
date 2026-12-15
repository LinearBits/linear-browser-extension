// Renders assets/icon.svg into the PNG set the build copies (assets/icons/).
// Run after editing the SVG: `npm run icons`. Uses sharp from the workspace;
// the build itself stays dependency-free and only copies the PNGs.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(path.join(root, 'assets/icon.svg'), 'utf8');
const out = path.join(root, 'assets/icons');
await mkdir(out, { recursive: true });

// The SVG keeps the 16px transparent margin the Web Store requires at 128px.
// The 16px and 32px toolbar icons drop it so the glyph stays legible.
const FULL_BLEED_MAX = 32;
const fullBleed = source.replace('viewBox="0 0 128 128"', 'viewBox="16 16 96 96"');
if (fullBleed === source) throw new Error('assets/icon.svg must keep viewBox="0 0 128 128".');

for (const size of [16, 32, 48, 96, 128]) {
  const png = await sharp(Buffer.from(size <= FULL_BLEED_MAX ? fullBleed : source), {
    density: 384,
  })
    .resize(size, size)
    // Unfiltered rows: package.mjs reads the 128px icon's pixels to check its safe area.
    .png({ compressionLevel: 9, adaptiveFiltering: false })
    .toBuffer();
  await writeFile(path.join(out, `icon${size}.png`), png);
}
console.log(`Rendered ${path.relative(root, out)}/icon{16,32,48,96,128}.png from assets/icon.svg.`);
