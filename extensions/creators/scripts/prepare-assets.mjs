import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const extensionRoot = fileURLToPath(new URL('../', import.meta.url));
const source = await readFile(new URL('../icon.svg', import.meta.url), 'utf8');
const icons = new URL('../public/icons/', import.meta.url);
await mkdir(icons, { recursive: true });
await copyFile(
  new URL('../src/styles/tokens.css', import.meta.url),
  new URL('../public/tokens.css', import.meta.url),
);

// icon.svg draws a 96px tile inside the 16px transparent margin the Web Store
// wants at 128px. The 16px and 32px toolbar icons drop that margin so the
// glyph is not a few pixels wide; 48px and up keep it, as Chrome expects.
const FULL_BLEED_MAX = 32;
const fullBleed = source.replace('viewBox="0 0 128 128"', 'viewBox="16 16 96 96"');
if (fullBleed === source) throw new Error('icon.svg must keep viewBox="0 0 128 128".');

for (const size of [16, 32, 48, 128]) {
  await sharp(Buffer.from(size <= FULL_BLEED_MAX ? fullBleed : source), { density: 384 })
    .resize(size, size)
    .png()
    .toFile(fileURLToPath(new URL(`icon${size}.png`, icons)));
}

process.stdout.write(`Prepared extension icons from ${extensionRoot}icon.svg\n`);
