import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    rgba.copy(raw, rowOff + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - r;
}

/**
 * Renders anti-aliased Preset Bridge icon:
 * - variant 'square': full #121212 canvas + subtle #2E2E2E hairline border + crisp #F0F0F0 bridge glyph
 * - variant 'round': circular #121212 badge with anti-aliased edge
 * - variant 'foreground': transparent adaptive-icon foreground padded to Android 66% safe zone
 */
function renderIconPng(size, variant) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = variant === 'foreground' ? 0.62 : 1.0;

  // All vector coordinates normalized to [0..1]
  const strokeHalf = 0.029 * scale;
  const mapCoord = (v) => 0.5 + (v - 0.5) * scale;

  // Dual opposing bridge arrows monogram (clean, centered, geometric)
  const segments = [
    // Top rail + right chevron
    [mapCoord(0.28), mapCoord(0.38), mapCoord(0.68), mapCoord(0.38)],
    [mapCoord(0.57), mapCoord(0.285), mapCoord(0.69), mapCoord(0.38)],
    [mapCoord(0.69), mapCoord(0.38), mapCoord(0.57), mapCoord(0.475)],
    // Bottom rail + left chevron
    [mapCoord(0.72), mapCoord(0.62), mapCoord(0.32), mapCoord(0.62)],
    [mapCoord(0.43), mapCoord(0.525), mapCoord(0.31), mapCoord(0.62)],
    [mapCoord(0.31), mapCoord(0.62), mapCoord(0.43), mapCoord(0.715)],
  ];

  // 4x4 supersampling for smooth anti-aliasing at every Android mipmap resolution
  const ss = 4;
  const invSs2 = 1 / (ss * ss);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = 0; sy < ss; sy++) {
        const y = (py + (sy + 0.5) / ss) / size;
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) / size;

          let r = 0;
          let g = 0;
          let b = 0;
          let a = 0;

          if (variant === 'square') {
            r = 18;
            g = 18;
            b = 18;
            a = 1;
            const frameSd = Math.abs(sdRoundedBox(x, y, 0.5, 0.5, 0.415, 0.415, 0.16));
            if (frameSd < 0.011) {
              r = 46;
              g = 46;
              b = 46;
            }
          } else if (variant === 'round') {
            const rad = Math.hypot(x - 0.5, y - 0.5);
            if (rad <= 0.49) {
              r = 18;
              g = 18;
              b = 18;
              a = 1;
              if (Math.abs(rad - 0.435) < 0.011) {
                r = 46;
                g = 46;
                b = 46;
              }
            }
          }

          // Foreground monogram (#F0F0F0)
          let minD = 99;
          for (const [ax, ay, bx, by] of segments) {
            const d = distSegment(x, y, ax, ay, bx, by);
            if (d < minD) minD = d;
          }
          if (minD <= strokeHalf) {
            r = 240;
            g = 240;
            b = 240;
            a = 1;
          }

          rAcc += r * a;
          gAcc += g * a;
          bAcc += b * a;
          aAcc += a;
        }
      }

      const outA = aAcc * invSs2;
      const off = (py * size + px) * 4;
      if (outA > 1e-6) {
        rgba[off] = Math.round(rAcc / aAcc);
        rgba[off + 1] = Math.round(gAcc / aAcc);
        rgba[off + 2] = Math.round(bAcc / aAcc);
        rgba[off + 3] = Math.round(outA * 255);
      } else {
        rgba[off] = 0;
        rgba[off + 1] = 0;
        rgba[off + 2] = 0;
        rgba[off + 3] = 0;
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

function writePng(targetPath, size, variant) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, renderIconPng(size, variant));
}

// 1. Web icons in public/
writePng(path.join(ROOT, 'public', 'icon-192.png'), 192, 'square');
writePng(path.join(ROOT, 'public', 'icon-512.png'), 512, 'square');
console.log('Generated web icons: public/icon-192.png, public/icon-512.png');

// 2. Android mipmap icons (if android/ exists)
const androidRes = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');
if (fs.existsSync(androidRes)) {
  const densities = [
    { dir: 'mipmap-mdpi', launcher: 48, fg: 108 },
    { dir: 'mipmap-hdpi', launcher: 72, fg: 162 },
    { dir: 'mipmap-xhdpi', launcher: 96, fg: 216 },
    { dir: 'mipmap-xxhdpi', launcher: 144, fg: 324 },
    { dir: 'mipmap-xxxhdpi', launcher: 192, fg: 432 },
  ];

  for (const d of densities) {
    const folder = path.join(androidRes, d.dir);
    writePng(path.join(folder, 'ic_launcher.png'), d.launcher, 'square');
    writePng(path.join(folder, 'ic_launcher_round.png'), d.launcher, 'round');
    writePng(path.join(folder, 'ic_launcher_foreground.png'), d.fg, 'foreground');
  }
  console.log('Generated Android mipmap icons across mdpi..xxxhdpi');
}
