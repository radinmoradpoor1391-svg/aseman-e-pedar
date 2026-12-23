/* ============================================================
   آسمان پدر — sky.js
   Canvas 2D interactive starfield.
   · deterministic star data from the API (never re-randomised)
   · baked static layer + small dynamic layer (twinkle/hover only)
   · grid index for O(1) hit-testing
   · 30 fps cap, pauses when hidden or off-screen, honours
     prefers-reduced-motion, DPR capped at 1.5
   ============================================================ */

(function () {
  'use strict';

  const A = window.Aseman;
  if (!A) return;

  const canvas = document.getElementById('skyCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: false });
  const frame = document.getElementById('skyFrame');
  const hoverLabel = document.getElementById('skyHover');
  const hint = document.getElementById('skyHint');
  const loading = document.getElementById('skyLoading');
  const countEl = document.getElementById('starCount');
  const randomBtn = document.getElementById('randomStarBtn');
  const moreBtn = document.getElementById('moreStarsBtn');

  const CHUNK = 500;
  const MAX_DPR = 1.5;
  const FPS_MS = 1000 / 30;

  const PALETTE = {
    white: { core: '#ffffff', glow: '255,255,255' },
    warm: { core: '#fff3dc', glow: '255,236,200' },
    gold: { core: '#ffd894', glow: '255,206,130' },
    // sender-only turquoise (#55E6F2) — chosen per session by main.js,
    // never sent by the server, never visible to anyone else
    own: { core: '#55E6F2', glow: '85,230,242' },
  };

  let W = 0, H = 0, dpr = 1;
  let stars = [];
  let total = 0;
  let index = new Map();          // "gx,gy" -> [starIndex]
  let sprites = {};               // color -> canvas
  let staticLayer = document.createElement('canvas');
  let sctx = staticLayer.getContext('2d');
  let hovered = -1;
  let flash = null;               // {i, t0} ring animation
  let birthGlow = null;           // {i, id, t0} delicate glow of a just-born star
  let running = false;
  let rafId = 0;
  let lastFrame = 0;
  let visible = false;
  let built = false;

  const reduced = A.reduced;
  const CELL = 0.05; // normalized grid

  /* ------------------ own stars (session-scoped) ----------------- */

  let ownIds = new Set(); // ids of stars THIS session created (main.js)

  function refreshOwn() {
    try {
      ownIds = (typeof A.ownStarIds === 'function' && A.ownStarIds()) || new Set();
    } catch {
      ownIds = new Set();
    }
  }

  /** Turquoise sprite for my own stars, the server's colour for everyone else. */
  function spriteFor(s) {
    if (ownIds.has(s.id)) return sprites.own || sprites.warm;
    return sprites[s.color] || sprites.warm;
  }

  /* ------------------------- sprites ---------------------------- */

  function makeSprite(glow, size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const grad = g.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, `rgba(255,255,255,1)`);
    grad.addColorStop(0.14, `rgba(${glow},0.96)`);
    grad.addColorStop(0.3, `rgba(${glow},0.42)`);
    grad.addColorStop(0.62, `rgba(${glow},0.1)`);
    grad.addColorStop(1, `rgba(${glow},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function buildSprites() {
    sprites = {};
    for (const key of Object.keys(PALETTE)) {
      sprites[key] = makeSprite(PALETTE[key].glow, 96);
    }
  }

  /* ------------------------ deterministic dust ------------------- */

  // fixed LCG so the faint background stars never move
  function dustStars(n) {
    let s = 1337;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        x: rnd(),
        y: rnd(),
        r: 0.4 + rnd() * 0.8,
        a: 0.1 + rnd() * 0.3,
      });
    }
    return out;
  }
  let dust = null;

  /* ------------------------- static layer ------------------------ */

  function drawStatic() {
    const c = staticLayer;
    c.width = Math.max(1, Math.round(W * dpr));
    c.height = Math.max(1, Math.round(H * dpr));
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // deep sky
    const bg = sctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#070c1a');
    bg.addColorStop(0.55, '#05080f');
    bg.addColorStop(1, '#04060c');
    sctx.fillStyle = bg;
    sctx.fillRect(0, 0, W, H);

    // faint nebulae
    let neb = sctx.createRadialGradient(W * 0.75, H * 0.2, 0, W * 0.75, H * 0.2, Math.max(W, H) * 0.6);
    neb.addColorStop(0, 'rgba(28,48,102,0.34)');
    neb.addColorStop(1, 'rgba(28,48,102,0)');
    sctx.fillStyle = neb;
    sctx.fillRect(0, 0, W, H);

    neb = sctx.createRadialGradient(W * 0.2, H * 0.85, 0, W * 0.2, H * 0.85, Math.max(W, H) * 0.5);
    neb.addColorStop(0, 'rgba(233,198,127,0.05)');
    neb.addColorStop(1, 'rgba(233,198,127,0)');
    sctx.fillStyle = neb;
    sctx.fillRect(0, 0, W, H);

    // distant dust
    if (!dust) dust = dustStars(Math.round((W * H) / 9000));
    for (const d of dust) {
      sctx.globalAlpha = d.a;
      sctx.fillStyle = '#dfe7ff';
      sctx.beginPath();
      sctx.arc(d.x * W, d.y * H, d.r, 0, Math.PI * 2);
      sctx.fill();
    }
    sctx.globalAlpha = 1;

    // message stars that do not twinkle (twinklers live in the dynamic pass)
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      if (s.twinkle) continue;
      const sp = spriteFor(s);
      const hs = s.size * 3;
      sctx.drawImage(sp, s.x * W - hs, s.y * H - hs, hs * 2, hs * 2);
    }

    // vignette
    const vig = sctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.78);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.5)');
    sctx.fillStyle = vig;
    sctx.fillRect(0, 0, W, H);
  }

  /* -------------------------- hit index -------------------------- */

  function buildIndex() {
    index = new Map();
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const k = `${Math.floor(s.x / CELL)},${Math.floor(s.y / CELL)}`;
      let arr = index.get(k);
      if (!arr) index.set(k, (arr = []));
      arr.push(i);
    }
  }

  function pick(px, py) {
    if (!stars.length) return -1;
    const nx = px / W;
    const ny = py / H;
    const gx = Math.floor(nx / CELL);
    const gy = Math.floor(ny / CELL);
    let best = -1;
    let bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = index.get(`${gx + dx},${gy + dy}`);
        if (!arr) continue;
        for (const i of arr) {
          const s = stars[i];
          const sx = s.x * W;
          const sy = s.y * H;
          const ddx = sx - px;
          const ddy = sy - py;
          const d2 = ddx * ddx + ddy * ddy;
          const r = Math.max(13, s.size * 2.4);
          if (d2 < r * r && d2 < bestD) {
            bestD = d2;
            best = i;
          }
        }
      }
    }
    return best;
  }

  /* --------------------------- rendering ------------------------- */

  function draw(now) {
    // static layer first (single blit)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(staticLayer, 0, 0);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = now / 1000;
    const motion = !reduced.matches;

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      if (!s.twinkle) continue;
      const phase = (s.id % 1000) * 0.0628;
      const speed = 0.5 + (s.id % 7) * 0.11;
      const wave = motion ? Math.sin(t * speed + phase) : 0;
      const alpha = 0.72 + wave * 0.26;
      const scale = 1 + wave * 0.08;
      const hs = s.size * 3 * scale;
      const sp = spriteFor(s);
      ctx.globalAlpha = Math.max(0.2, Math.min(1, alpha));
      ctx.drawImage(sp, s.x * W - hs, s.y * H - hs, hs * 2, hs * 2);
    }
    ctx.globalAlpha = 1;

    // hover glow
    if (hovered >= 0 && stars[hovered]) {
      const s = stars[hovered];
      const hs = s.size * 4.6;
      const sp = spriteFor(s);
      ctx.globalAlpha = 0.55;
      ctx.drawImage(sp, s.x * W - hs, s.y * H - hs, hs * 2, hs * 2);
      ctx.globalAlpha = 1;
    }

    // selection ring
    if (flash) {
      const age = (now - flash.t0) / 900;
      if (age >= 1) flash = null;
      else {
        const s = stars[flash.i];
        if (s) {
          const sx = s.x * W;
          const sy = s.y * H;
          ctx.strokeStyle = `rgba(233,198,127,${(1 - age) * 0.8})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(sx, sy, 8 + age * 34, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // fresh star: a delicate breath of light that settles into the normal glow
    if (birthGlow) {
      const age = (now - birthGlow.t0) / 2600;
      const s = stars[birthGlow.i];
      if (age >= 1 || !s || s.id !== birthGlow.id) birthGlow = null;
      else {
        const env = Math.sin(Math.min(1, Math.max(0, age)) * Math.PI); // rise & settle
        const hs = s.size * (3 + env * 3.4);
        const sp = spriteFor(s);
        ctx.globalAlpha = 0.3 + env * 0.7;
        ctx.drawImage(sp, s.x * W - hs, s.y * H - hs, hs * 2, hs * 2);
        ctx.globalAlpha = 1;
      }
    }
  }

  /* ------------------------ animation loop ----------------------- */

  function frameLoop(now) {
    rafId = 0;
    if (!running) return;
    if (now - lastFrame >= FPS_MS) {
      lastFrame = now - ((now - lastFrame) % FPS_MS);
      draw(now);
    }
    schedule();
  }

  function schedule() {
    if (running && !rafId) rafId = requestAnimationFrame(frameLoop);
  }

  function setRunning(v) {
    if (v === running) return;
    running = v;
    if (v) {
      lastFrame = 0;
      schedule();
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function evaluateLoop() {
    const should = visible && !document.hidden && !reduced.matches && built;
    setRunning(should);
    if (!should && built) draw(performance.now()); // static/frozen frame
  }

  document.addEventListener('visibilitychange', evaluateLoop);

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        visible = entries[0].isIntersecting;
        evaluateLoop();
      },
      { rootMargin: '120px' }
    ).observe(frame);
  } else {
    visible = true;
  }

  /* --------------------------- resize ---------------------------- */

  let resizeQueued = false;
  function resize() {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      const rect = frame.getBoundingClientRect();
      const nw = Math.max(1, Math.round(rect.width));
      const nh = Math.max(1, Math.round(rect.height));
      const ndpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      if (nw === W && nh === H && ndpr === dpr && built) return;
      W = nw;
      H = nh;
      dpr = ndpr;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';
      dust = null; // rescale dust field
      if (built) {
        drawStatic();
        draw(performance.now());
      }
    });
  }

  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(frame);
  window.addEventListener('resize', resize, { passive: true });

  /* ------------------------- interaction ------------------------- */

  function pointerPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function setHover(i, px, py) {
    if (i === hovered) {
      if (i >= 0 && px !== undefined) positionLabel(px, py);
      return;
    }
    hovered = i;
    canvas.classList.toggle('is-hover', i >= 0);
    if (i < 0) {
      hoverLabel.hidden = true;
      return;
    }
    const s = stars[i];
    hoverLabel.textContent = 'پیامی برای پدر';
    hoverLabel.hidden = false;
    if (px !== undefined) positionLabel(px, py);
  }

  function positionLabel(px, py) {
    const x = Math.max(70, Math.min(W - 70, px));
    const y = Math.max(34, py);
    hoverLabel.style.transform = `translate(${x}px, ${y}px) translate(-50%, -160%)`;
  }

  let hintHidden = false;
  function hideHint() {
    if (hintHidden) return;
    hintHidden = true;
    hint.classList.add('hide');
  }

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const p = pointerPos(e);
    setHover(pick(p.x, p.y), p.x, p.y);
  });
  canvas.addEventListener('pointerleave', () => setHover(-1));

  canvas.addEventListener('click', (e) => {
    const p = pointerPos(e);
    const i = pick(p.x, p.y);
    if (i < 0) return;
    hideHint();
    openStar(i);
  });

  async function openStar(i) {
    const s = stars[i];
    if (!s) return;
    flash = { i, t0: performance.now() };
    if (running) schedule();
    try {
      const msg = await A.api('/api/messages/' + s.id);
      A.openMessage(msg);
    } catch {
      /* message may have been removed; ignore */
    }
  }

  randomBtn.addEventListener('click', () => {
    if (!stars.length) return;
    hideHint();
    openStar(Math.floor(Math.random() * stars.length));
  });

  /* --------------------------- data ------------------------------ */

  function rebuild() {
    buildIndex();
    drawStatic();
    built = true;
    resize();
    evaluateLoop();
  }

  function updateCount() {
    if (countEl) countEl.textContent = A.fa(total);
    const remaining = total - stars.length;
    if (remaining > 0) {
      moreBtn.hidden = false;
      moreBtn.textContent = `نمایش ${A.fa(Math.min(CHUNK, remaining))} ستاره دیگر`;
    } else {
      moreBtn.hidden = true;
    }
  }

  /**
   * Add a star that was just published (submission response) — updates the
   * counter and repaints the sky without refetching the whole list.
   */
  A.addStar = function addStar(star) {
    if (!star || typeof star.id !== 'number') return false;
    if (stars.some((s) => s.id === star.id)) return false;
    refreshOwn(); // main.js already remembered the id → draw it turquoise now
    stars.push({
      id: star.id,
      x: star.x,
      y: star.y,
      size: star.size,
      color: star.color,
      twinkle: star.twinkle ? 1 : 0,
    });
    total = Math.max(total, stars.length);
    updateCount();
    if (stars.length && hint) hideHint(); // «هنوز ستاره‌ای نیست» no longer true
    rebuild();
    return true;
  };

  /**
   * Delicate birth-glow on a specific star (the sender's own new star),
   * played once the cinematic overlay has faded away. Skipped entirely
   * when the user prefers reduced motion.
   */
  A.glowStar = function glowStar(id) {
    if (reduced.matches || typeof id !== 'number') return false;
    const i = stars.findIndex((s) => s.id === id);
    if (i < 0) return false;
    birthGlow = { i, id, t0: performance.now() };
    evaluateLoop();
    return true;
  };

  async function loadChunk(offset) {
    const data = await A.api(`/api/sky?offset=${offset}&limit=${CHUNK}`);
    total = data.total;
    if (offset === 0) stars = [];
    const seen = new Set(stars.map((s) => s.id));
    for (const s of data.stars) {
      if (!seen.has(s.id)) stars.push(s);
    }
    updateCount();
    if (stars.length) rebuild();
    if (loading) loading.classList.add('hide');
    if (hint && !stars.length) hint.textContent = 'هنوز ستاره‌ای نیست — اولین ستاره را تو روشن کن';
  }

  moreBtn.addEventListener('click', async () => {
    moreBtn.disabled = true;
    try {
      await loadChunk(stars.length);
    } finally {
      moreBtn.disabled = false;
    }
  });

  buildSprites();
  refreshOwn(); // session-persisted own-star ids before the first paint
  resize();
  loadChunk(0).catch(() => {
    if (loading) {
      loading.textContent = 'ارتباط با آسمان برقرار نشد. کمی بعد دوباره تلاش کن.';
    }
  });
})();
