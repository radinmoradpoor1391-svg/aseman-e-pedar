import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');

/** Minimal .env loader (no dependency). Existing process.env wins. */
function loadEnvFile() {
  const p = path.join(ROOT, '.env');
  if (!existsSync(p)) return;
  let txt;
  try { txt = readFileSync(p, 'utf8'); } catch { return; }
  for (const line of txt.split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#')) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
loadEnvFile();

const isProd = process.env.NODE_ENV === 'production';

/**
 * Admin credentials — hashed at rest.
 *   ADMIN_PASSWORD_HASH  preferred: a self-describing scrypt hash
 *                        (`scrypt$N$r$p$salt$hash`, see server/auth.js)
 *   ADMIN_PASSWORD       dev convenience only; hashed in memory at startup
 *                        and never written anywhere by the app.
 */
let adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
let adminPasswordHash = (process.env.ADMIN_PASSWORD_HASH || '').trim();
let generatedPassword = false;

if (!adminPassword && !adminPasswordHash) {
  if (isProd) {
    console.error('FATAL: set ADMIN_PASSWORD_HASH (preferred) or ADMIN_PASSWORD when NODE_ENV=production.');
    process.exit(1);
  }
  adminPassword = randomBytes(18).toString('base64url');
  generatedPassword = true;
}

export const config = {
  isProd,
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
  trustProxy: process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1',
  publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || 'data'),
  adminPassword,
  adminPasswordHash,
  generatedPassword,
  sessionTtlMs: 30 * 24 * 60 * 60 * 1000, // 30 days
  bodyLimit: 16 * 1024,
};
