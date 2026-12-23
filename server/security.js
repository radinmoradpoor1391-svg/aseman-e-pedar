import { config } from './config.js';

/** Whether the current request arrived over HTTPS (directly or via trusted proxy). */
export function isSecureRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  if (config.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https') return true;
  return false;
}

const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
];

/** Apply standard security headers to every response. */
export function applySecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  const directives = [...CSP];
  if (isSecureRequest(req)) {
    directives.push('upgrade-insecure-requests');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('Content-Security-Policy', directives.join('; '));
}

/** Same-origin check for state-changing requests (extra CSRF layer). */
export function validOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin form/fetch may omit it; CSRF token still required
  try {
    const o = new URL(String(origin));
    const host = String(req.headers.host || '').toLowerCase();
    return o.host.toLowerCase() === host;
  } catch {
    return false;
  }
}
