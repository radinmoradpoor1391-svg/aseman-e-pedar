import { createHash } from 'node:crypto';

/**
 * Deterministic star placement.
 *
 * Positions are derived from the message id (SHA-256), refined with bounded
 * rejection-sampling so stars keep a pleasing minimum separation, then stored
 * in the database — so a star never jumps between refreshes.
 */

const CELL = 0.05; // normalized grid cell (20 × 20 cells)

function digest(str) {
  return createHash('sha256').update(str).digest();
}

function u32(bytes, off) {
  return ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
}

function toUnit(bytes, off) {
  return u32(bytes, off) / 4294967296;
}

function cellKey(x, y) {
  return `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
}

/**
 * @param {number} id message id
 * @param {Array<{x:number,y:number}>} existing approved star positions
 * @returns {{x:number,y:number,size:number,color:string,twinkle:number}}
 */
export function generateStar(id, existing = []) {
  // spatial hash of neighbours for O(1) proximity checks
  const grid = new Map();
  for (const p of existing) {
    const k = cellKey(p.x, p.y);
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(p);
  }

  const count = existing.length;
  // aim for ~0.55/√n separation, clamped to sane bounds
  const minDist = Math.min(0.12, Math.max(0.016, 0.55 / Math.sqrt(count + 1)));
  const minDist2 = minDist * minDist;
  const cx = Math.floor(minDist / CELL) + 1;

  let x = 0.5;
  let y = 0.5;
  let placed = count === 0;

  for (let attempt = 0; attempt < 18 && !placed; attempt++) {
    const h = digest(`aseman-star-v1:${id}:${attempt}`);
    x = 0.035 + toUnit(h, 0) * 0.93;
    y = 0.045 + toUnit(h, 8) * 0.91;

    const gx = Math.floor(x / CELL);
    const gy = Math.floor(y / CELL);
    let ok = true;
    for (let dx = -cx; dx <= cx && ok; dx++) {
      for (let dy = -cx; dy <= cx && ok; dy++) {
        const bucket = grid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const p of bucket) {
          const ddx = p.x - x;
          const ddy = p.y - y;
          if (ddx * ddx + ddy * ddy < minDist2) { ok = false; break; }
        }
      }
    }
    placed = ok;
  }

  const h = digest(`aseman-star-v1:${id}:meta`);
  // most stars are small, a few are larger heroes
  const size = 1.3 + Math.pow(toUnit(h, 0), 2.2) * 2.6; // 1.3 – 3.9
  const cr = toUnit(h, 4);
  const color = cr < 0.45 ? 'warm' : cr < 0.8 ? 'gold' : 'white';
  const twinkle = toUnit(h, 8) < 0.3 ? 1 : 0;

  return {
    x: Math.round(x * 1e6) / 1e6,
    y: Math.round(y * 1e6) / 1e6,
    size: Math.round(size * 100) / 100,
    color,
    twinkle,
  };
}
