/* ============================================================
   generate-assets.js
   Builds the social preview (og.png), favicon.svg, favicon.png
   and favicon.ico with zero dependencies (raw PNG encoding via
   node:zlib). Run: npm run generate:assets
   ============================================================ */

import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');

/* ----------------------------- PNG ------------------------------ */

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((crc32(crcBuf) >>> 0));
  return Buffer.concat([len, t, data, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* --------------------------- helpers ---------------------------- */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(a, b, t) { return a + (b - a) * t; }

/* ------------------------ OG image 1200×630 -------------------- */

function buildOG() {
  const W = 1200, H = 630;
  const img = Buffer.alloc(W * H * 4);
  const rnd = mulberry32(20260615);

  // pre-compute star list
  const stars = [];
  for (let i = 0; i < 260; i++) {
    const gold = rnd() < 0.35;
    stars.push({
      x: rnd() * W,
      y: rnd() * H,
      r: 0.5 + Math.pow(rnd(), 2) * 1.9,
      a: 0.15 + Math.pow(rnd(), 1.4) * 0.75,
      gold,
    });
  }
  // one hero star with halo
  const hero = { x: W * 0.72, y: H * 0.3, r: 2.6, a: 1, gold: true };

  const put = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    const i = (y * W + x) * 4;
    const na = Math.min(1, a);
    img[i] = Math.round(mix(img[i], r, na));
    img[i + 1] = Math.round(mix(img[i + 1], g, na));
    img[i + 2] = Math.round(mix(img[i + 2], b, na));
    img[i + 3] = 255;
  };

  // background: vertical navy gradient + soft glows
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const base = [
      mix(9, 4, t),    // r
      mix(14, 6, t),   // g
      mix(30, 12, t),  // b
    ];
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      img[i] = Math.round(base[0]);
      img[i + 1] = Math.round(base[1]);
      img[i + 2] = Math.round(base[2]);
      img[i + 3] = 255;
    }
  }

  // nebula glow (top-left, blue) and warm glow (bottom-center, gold)
  const glows = [
    { cx: W * 0.2, cy: H * 0.1, rad: 640, col: [30, 54, 116], strength: 0.5 },
    { cx: W * 0.8, cy: H * 0.85, rad: 560, col: [233, 198, 127], strength: 0.1 },
    { cx: W * 0.55, cy: H * 0.45, rad: 700, col: [20, 36, 82], strength: 0.35 },
  ];
  for (const gl of glows) {
    const x0 = Math.max(0, Math.floor(gl.cx - gl.rad));
    const x1 = Math.min(W, Math.ceil(gl.cx + gl.rad));
    const y0 = Math.max(0, Math.floor(gl.cy - gl.rad));
    const y1 = Math.min(H, Math.ceil(gl.cy + gl.rad));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x - gl.cx, dy = y - gl.cy;
        const d = Math.sqrt(dx * dx + dy * dy) / gl.rad;
        if (d >= 1) continue;
        const a = Math.pow(1 - d, 2.2) * gl.strength;
        put(x, y, gl.col[0], gl.col[1], gl.col[2], a);
      }
    }
  }

  // draw a star: soft core + halo
  const drawStar = (s) => {
    const halo = s.r * 7;
    const x0 = Math.floor(s.x - halo), x1 = Math.ceil(s.x + halo);
    const y0 = Math.floor(s.y - halo), y1 = Math.ceil(s.y + halo);
    const col = s.gold ? [255, 214, 150] : [240, 244, 255];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x - s.x, dy = y - s.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        let a = 0;
        if (d < s.r) a = s.a;
        else if (d < halo) a = s.a * Math.pow(1 - (d - s.r) / (halo - s.r), 2.4) * 0.55;
        if (a > 0.003) put(x, y, col[0], col[1], col[2], a);
      }
    }
  };

  for (const s of stars) drawStar(s);
  drawStar(hero);
  // extra glow around hero
  for (let y = Math.floor(hero.y - 60); y < hero.y + 60; y++) {
    for (let x = Math.floor(hero.x - 60); x < hero.x + 60; x++) {
      const d = Math.hypot(x - hero.x, y - hero.y);
      if (d < 60) put(x, y, 255, 214, 150, Math.pow(1 - d / 60, 3) * 0.28);
    }
  }

  // vignette
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W / 2);
      const dy = (y - H / 2) / (H / 2);
      const d = Math.sqrt(dx * dx + dy * dy) / 1.42;
      if (d > 0.55) {
        const a = Math.min(0.55, (d - 0.55) * 1.15);
        const i = (y * W + x) * 4;
        img[i] = Math.round(img[i] * (1 - a));
        img[i + 1] = Math.round(img[i + 1] * (1 - a));
        img[i + 2] = Math.round(img[i + 2] * (1 - a));
      }
    }
  }

  return encodePNG(W, H, img);
}

/* --------------------------- favicon ---------------------------- */

function starPoints(cx, cy, r, inner) {
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const ang = (Math.PI / 4) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r * inner;
    pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
  }
  return pts;
}

function fillPoly(rgba, W, H, pts, col, alpha = 1) {
  // scanline fill
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  minY = Math.max(0, Math.floor(minY));
  maxY = Math.min(H - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.round(xs[i]));
      const x1 = Math.min(W - 1, Math.round(xs[i + 1]));
      for (let x = x0; x <= x1; x++) {
        const idx = (y * W + x) * 4;
        rgba[idx] = Math.round(rgba[idx] + (col[0] - rgba[idx]) * alpha);
        rgba[idx + 1] = Math.round(rgba[idx + 1] + (col[1] - rgba[idx + 1]) * alpha);
        rgba[idx + 2] = Math.round(rgba[idx + 2] + (col[2] - rgba[idx + 2]) * alpha);
        rgba[idx + 3] = 255;
      }
    }
  }
}

function buildFaviconPNG(size) {
  const W = size, H = size;
  const img = Buffer.alloc(W * H * 4);

  // rounded navy square
  const r = size * 0.22;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // distance to rounded rect
      const dx = Math.max(r - x, x - (W - 1 - r), 0);
      const dy = Math.max(r - y, y - (H - 1 - r), 0);
      const d = Math.sqrt(dx * dx + dy * dy);
      const a = d <= r - 0.5 ? 1 : d >= r + 0.5 ? 0 : r + 0.5 - d;
      if (a > 0) {
        const t = y / H;
        img[i] = Math.round(mix(11, 5, t));
        img[i + 1] = Math.round(mix(17, 8, t));
        img[i + 2] = Math.round(mix(36, 17, t));
        img[i + 3] = Math.round(a * 255);
      }
    }
  }

  // gold 4-point star
  const cx = W / 2, cy = H / 2;
  const R = size * 0.34;
  fillPoly(img, W, H, starPoints(cx, cy, R, 0.2), [233, 198, 127]);
  // white-hot centre
  fillPoly(img, W, H, starPoints(cx, cy, R * 0.42, 0.24), [255, 246, 226]);

  return encodePNG(W, H, img);
}

function pngToIco(png, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(1, 4); // count
  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0; // palette
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);  // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // 6 + 16
  return Buffer.concat([header, entry, png]);
}

/* ------------------------- favicon.svg -------------------------- */

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#0a1122"/>
  <path d="M32 9c1.4 11.2 8.8 18.8 20 21-11.2 2.2-18.6 9.8-20 21-1.4-11.2-8.8-18.8-20-21 11.2-2.2 18.6-9.8 20-21Z" fill="#e9c67f"/>
  <path d="M32 22c.7 5.6 4.4 9.4 10 10.5-5.6 1.1-9.3 4.9-10 10.5-.7-5.6-4.4-9.4-10-10.5 5.6-1.1 9.3-4.9 10-10.5Z" fill="#fff6e2"/>
</svg>
`;

/* ------------------------------ run ----------------------------- */

mkdirSync(path.join(PUB, 'assets'), { recursive: true });

const og = buildOG();
writeFileSync(path.join(PUB, 'assets', 'og.png'), og);
console.log(`og.png      ${(og.length / 1024).toFixed(1)} KB`);

const fav32 = buildFaviconPNG(32);
writeFileSync(path.join(PUB, 'favicon.ico'), pngToIco(fav32, 32));
console.log(`favicon.ico ${(fav32.length / 1024).toFixed(1)} KB (png-encoded)`);

const fav64 = buildFaviconPNG(64);
writeFileSync(path.join(PUB, 'favicon.png'), fav64);
console.log(`favicon.png ${(fav64.length / 1024).toFixed(1)} KB`);

writeFileSync(path.join(PUB, 'favicon.svg'), FAVICON_SVG);
console.log('favicon.svg written');

console.log('done.');
