import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(await readFile(path.join(root, 'store/media/spec.json'), 'utf8'));
const failures = [];
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function inspectPng(data) {
  if (data.length < 45 || !data.subarray(0, 8).equals(pngSignature)) {
    throw new Error('expected a PNG file');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let sawHeader = false;
  let sawImageData = false;
  let sawSrgb = false;
  let sawSrgbGamma = false;
  let sawSrgbChromaticities = false;
  let sawSrgbIccProfile = false;
  let sawEnd = false;

  while (offset < data.length) {
    if (offset + 12 > data.length) throw new Error('truncated PNG chunk');
    const length = data.readUInt32BE(offset);
    const typeStart = offset + 4;
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + length;
    const chunkEnd = bodyEnd + 4;
    if (chunkEnd > data.length) throw new Error('truncated PNG chunk');

    const type = data.toString('ascii', typeStart, bodyStart);
    const expectedCrc = data.readUInt32BE(bodyEnd);
    const actualCrc = crc32(data.subarray(typeStart, bodyEnd));
    if (expectedCrc !== actualCrc) throw new Error(`${type} chunk checksum mismatch`);

    if (!sawHeader && type !== 'IHDR') throw new Error('IHDR must be the first PNG chunk');
    if (type === 'IHDR') {
      if (sawHeader || length !== 13) throw new Error('invalid IHDR chunk');
      sawHeader = true;
      width = data.readUInt32BE(bodyStart);
      height = data.readUInt32BE(bodyStart + 4);
      const bitDepth = data[bodyStart + 8];
      const colorType = data[bodyStart + 9];
      if (bitDepth !== 8 || colorType !== 2) throw new Error('expected opaque 8-bit RGB pixels');
    } else if (type === 'IDAT') {
      sawImageData = true;
    } else if (type === 'sRGB') {
      if (length !== 1 || data[bodyStart] > 3) throw new Error('invalid sRGB rendering intent');
      sawSrgb = true;
    } else if (type === 'gAMA') {
      if (length !== 4) throw new Error('invalid gAMA chunk');
      sawSrgbGamma = data.readUInt32BE(bodyStart) === 45455;
    } else if (type === 'cHRM') {
      if (length !== 32) throw new Error('invalid cHRM chunk');
      const expected = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];
      sawSrgbChromaticities = expected.every(
        (value, index) => data.readUInt32BE(bodyStart + index * 4) === value,
      );
    } else if (type === 'iCCP') {
      const separator = data.indexOf(0, bodyStart);
      if (separator < bodyStart || separator + 2 > bodyEnd || data[separator + 1] !== 0) {
        throw new Error('invalid iCCP chunk');
      }
      try {
        const profile = inflateSync(data.subarray(separator + 2, bodyEnd));
        const name = data.toString('latin1', bodyStart, separator).toLowerCase();
        sawSrgbIccProfile =
          name.includes('srgb') &&
          profile.length >= 40 &&
          profile.toString('ascii', 16, 20) === 'RGB ' &&
          profile.toString('ascii', 36, 40) === 'acsp';
      } catch {
        throw new Error('invalid compressed ICC profile');
      }
    } else if (type === 'tRNS') {
      throw new Error('transparency is not allowed');
    } else if (type === 'IEND') {
      if (length !== 0) throw new Error('invalid IEND chunk');
      sawEnd = true;
      if (chunkEnd !== data.length) throw new Error('unexpected data after IEND');
    }

    offset = chunkEnd;
    if (sawEnd) break;
  }

  if (!sawHeader || !sawImageData || !sawEnd) throw new Error('incomplete PNG structure');
  if (!sawSrgb && !(sawSrgbGamma && sawSrgbChromaticities) && !sawSrgbIccProfile) {
    throw new Error('missing sRGB color profile');
  }
  return { width, height };
}

for (const asset of spec.assets) {
  const file = path.join(root, 'store/media', asset.file);
  let data;
  try {
    data = await readFile(file);
  } catch {
    failures.push(`${asset.file}: missing`);
    continue;
  }
  let dimensions;
  try {
    dimensions = inspectPng(data);
  } catch (error) {
    failures.push(`${asset.file}: ${error instanceof Error ? error.message : 'invalid PNG file'}`);
    continue;
  }
  if (dimensions.width !== asset.width || dimensions.height !== asset.height) {
    failures.push(
      `${asset.file}: expected ${asset.width}x${asset.height}, received ${dimensions.width}x${dimensions.height}`,
    );
  }
}

if (failures.length) {
  console.error(`Store media is not release-ready:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}

console.log(`Validated ${spec.assets.length} real marketplace PNG assets.`);
