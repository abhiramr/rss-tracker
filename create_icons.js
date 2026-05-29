// Run: node create_icons.js
const zlib = require('node:zlib');
const fs = require('node:fs');

const crcTable = (() => {
  const t = [];
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t.push(c);
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const tb = Buffer.from(type, 'ascii');
  const all = Buffer.concat([tb, data]);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(all));
  return Buffer.concat([len, tb, data, crc]);
}

function makePNG(size) {
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB

  const rows = [];
  const cx = size / 2, cy = size / 2, r = size * 0.46, pad = size * 0.05;

  for (let y = 0; y < size; y++) {
    rows.push(0); // filter: None
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > r) {
        rows.push(255, 255, 255); // white bg
        continue;
      }
      // RSS icon: orange circle with white arcs
      const nx = (x - pad) / (size - pad * 2);
      const ny = (y - pad) / (size - pad * 2);

      // dot in bottom-left
      const dotX = 0.18, dotY = 0.82, dotR = 0.10;
      const ddist = Math.sqrt((nx - dotX) ** 2 + (ny - dotY) ** 2);
      if (ddist < dotR) { rows.push(255, 255, 255); continue; }

      // inner arc
      const arcDist1 = Math.sqrt((nx - 0.1) ** 2 + (ny - 0.9) ** 2);
      if (arcDist1 > 0.22 && arcDist1 < 0.32 && nx < 0.7 && ny > 0.3) { rows.push(255, 255, 255); continue; }

      // outer arc
      const arcDist2 = Math.sqrt((nx - 0.1) ** 2 + (ny - 0.9) ** 2);
      if (arcDist2 > 0.46 && arcDist2 < 0.58 && nx < 0.85 && ny > 0.15) { rows.push(255, 255, 255); continue; }

      rows.push(249, 115, 22); // orange
    }
  }

  const idat = zlib.deflateSync(Buffer.from(rows));
  return Buffer.concat([header, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

fs.mkdirSync('icons', { recursive: true });
for (const size of [16, 48, 128]) {
  fs.writeFileSync(`icons/icon${size}.png`, makePNG(size));
  console.log(`icons/icon${size}.png created`);
}
