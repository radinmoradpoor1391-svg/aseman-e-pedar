/** Tiny path router: `/api/messages/:id/approve` style patterns. */

const routes = [];

export function on(method, pattern, handler) {
  routes.push({
    method: method.toUpperCase(),
    parts: pattern.split('/').filter(Boolean),
    handler,
  });
}

/**
 * Find a matching route.
 * @returns {{handler:Function, params:Object}|null}
 */
export function dispatch(req, res, pathname, query) {
  const segs = pathname.split('/').filter(Boolean);
  for (const r of routes) {
    if (r.method !== req.method) continue;
    if (r.parts.length !== segs.length) continue;
    const params = Object.create(null);
    let matched = true;
    for (let i = 0; i < r.parts.length; i++) {
      const p = r.parts[i];
      if (p.startsWith(':')) {
        params[p.slice(1)] = decodeURIComponent(segs[i]);
      } else if (p !== segs[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return { handler: r.handler, params };
  }
  return null;
}
