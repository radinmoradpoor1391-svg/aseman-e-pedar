/* ============================================================
   آسمان پدر — main.js
   Shared utilities, navigation, message modal, compose form,
   community message feed.
   ============================================================ */

(function () {
  'use strict';

  const A = (window.Aseman = window.Aseman || {});

  /* --------------------------- helpers -------------------------- */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const faNum = new Intl.NumberFormat('fa-IR');

  A.$ = $;
  A.$$ = $;
  A.fa = (n) => faNum.format(n);
  A.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  A.fmtDate = (ts) => {
    try {
      return new Date(ts).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch {
      return '';
    }
  };

  A.csrfToken = () => {
    const m = document.cookie.match(/(?:^|;\s*)sky_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  };

  /** fetch wrapper: JSON in/out, CSRF header on unsafe methods. */
  A.api = async function api(path, opts = {}) {
    const options = { method: opts.method || 'GET', headers: { Accept: 'application/json' } };
    if (opts.body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(opts.body);
    }
    if (options.method !== 'GET' && options.method !== 'HEAD') {
      options.headers['X-CSRF-Token'] = A.csrfToken();
    }
    const res = await fetch(path, options);
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'خطایی رخ داد. لطفاً دوباره تلاش کن.');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  };

  /* --------------- my own stars (session-only, turquoise) ---------- */

  const OWN_STARS_KEY = 'aseman:own-stars';

  /**
   * Ids of the stars THIS browser session created — sessionStorage only.
   * Never sent to the server, never stored as a public colour; the set
   * disappears automatically when the session ends (tab/browser closed),
   * so the star falls back to the normal gold for everyone.
   */
  A.ownStarIds = function ownStarIds() {
    try {
      const arr = JSON.parse(sessionStorage.getItem(OWN_STARS_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr.filter((n) => Number.isInteger(n)) : []);
    } catch {
      return new Set();
    }
  };

  A.rememberOwnStar = function rememberOwnStar(id) {
    try {
      const set = A.ownStarIds();
      set.add(id);
      sessionStorage.setItem(OWN_STARS_KEY, JSON.stringify([...set].slice(-200)));
    } catch {
      /* storage unavailable — the star simply stays the normal gold */
    }
  };

  /* ------------------------- header / nav ----------------------- */

  const head = $('#siteHead');
  const onScroll = () => head.classList.toggle('scrolled', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  const navToggle = $('#navToggle');
  const nav = $('#mainNav');
  navToggle.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'بستن منو' : 'باز کردن منو');
  });
  nav.addEventListener('click', (e) => {
    if (e.target.closest('a')) {
      nav.classList.remove('open');
      navToggle.setAttribute('aria-expanded', 'false');
    }
  });

  /* ------------------------ reveal on scroll -------------------- */

  const revealEls = $$('.reveal');
  if (A.reduced.matches || !('IntersectionObserver' in window)) {
    revealEls.forEach((el) => el.classList.add('in'));
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            en.target.classList.add('in');
            io.unobserve(en.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    revealEls.forEach((el) => io.observe(el));
  }

  /* --------------------- active nav section --------------------- */

  const sections = ['sky', 'compose', 'messages', 'about']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  if ('IntersectionObserver' in window && sections.length) {
    const navLinks = $$('#mainNav a');
    const spy = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          navLinks.forEach((a) =>
            a.classList.toggle('active', a.getAttribute('href') === '#' + en.target.id)
          );
        }
      },
      { rootMargin: '-35% 0px -55% 0px' }
    );
    sections.forEach((s) => spy.observe(s));
  }

  /* ------------------------- message modal ---------------------- */

  const modal = $('#msgModal');
  const modalText = $('#modalText');
  const modalBy = $('#modalBy');
  const modalDate = $('#modalDate');
  let lastFocus = null;

  A.openMessage = function openMessage(msg) {
    modalText.textContent = msg.message;
    modalBy.textContent = msg.nickname ? '— ' + msg.nickname : '— یک فرزند';
    modalDate.textContent = msg.created_at ? A.fmtDate(msg.created_at) : '';
    modalDate.hidden = !msg.created_at;

    lastFocus = document.activeElement;
    modal.hidden = false;
    requestAnimationFrame(() => modal.classList.add('open'));
    document.body.style.overflow = 'hidden';
    $('.modal-close', modal).focus();
  };

  function closeModal() {
    modal.classList.remove('open');
    document.body.style.overflow = '';
    const done = () => {
      modal.hidden = true;
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    };
    if (A.reduced.matches) done();
    else setTimeout(done, 300);
  }

  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (modal.hidden) return;
    if (e.key === 'Escape') { closeModal(); return; }
    if (e.key === 'Tab') {
      const focusables = $$('button, [href], input, [tabindex]:not([tabindex="-1"])', modal)
        .filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* -------------------------- compose form ---------------------- */

  const form = $('#composeForm');
  const msgInput = $('#messageInput');
  const nickInput = $('#nicknameInput');
  const consentInput = $('#consentInput');
  const hpInput = $('#hpInput');
  const charCount = $('#charCount');
  const formError = $('#formError');
  const submitBtn = $('#submitBtn');
  const successPanel = $('#composeSuccess');
  const birth = $('#starBirth');
  const formStartedAt = Date.now();
  const submitLabel = submitBtn.textContent;

  function updateCount() {
    const n = [...msgInput.value].length;
    charCount.textContent = `${A.fa(n)} / ${A.fa(200)}`;
    charCount.classList.toggle('warn', n >= 180);
  }
  msgInput.addEventListener('input', updateCount);
  updateCount();

  function showError(text) {
    formError.textContent = text;
    formError.hidden = false;
  }
  function clearError() {
    formError.hidden = true;
    formError.textContent = '';
  }
  msgInput.addEventListener('input', clearError);

  /* ------------------ cinematic star birth sequence --------------- */
  /* Timeline (ms): fade out → dark hold → canvas star breathes →
     fade back in. Everything is guarded: reduced-motion skips it,
     a failure never blocks the submitted message or its star.        */
  const BIRTH = { fadeOut: 1200, hold: 3400, star: 3000, fadeIn: 1400, safety: 16000 };
  const GLOW_DELAY = BIRTH.fadeOut + BIRTH.hold + BIRTH.star - 200; // sky returns
  let birthRaf = 0;
  let birthRunning = false;

  function startBirthCanvas(durationMs) {
    try {
      const c = document.getElementById('birthCanvas');
      if (!c || !c.getContext) return;
      const g = c.getContext('2d');
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5); // same cap as the sky
      const w = window.innerWidth;
      const h = window.innerHeight;
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
      const cx = (c.width / 2);
      const cy = (c.height / 2);
      const t0 = performance.now();

      const frame = (now) => {
        const p = (now - t0) / durationMs;
        if (p >= 1) { birthRaf = 0; return; } // freeze last frame; CSS fades it
        const appear = Math.min(1, p * 5);
        const pulse = 0.5 + 0.5 * Math.sin(p * Math.PI * 3.5); // light waxes & wanes
        const alpha = appear * (0.5 + 0.5 * pulse);
        const r = (2.5 + pulse * 2.2) * dpr;

        g.clearRect(0, 0, c.width, c.height);

        // soft gold-white halo
        const halo = g.createRadialGradient(cx, cy, 0, cx, cy, r * 14);
        halo.addColorStop(0, `rgba(255,248,232,${(0.5 * alpha).toFixed(3)})`);
        halo.addColorStop(0.25, `rgba(240,214,150,${(0.2 * alpha).toFixed(3)})`);
        halo.addColorStop(1, 'rgba(240,214,150,0)');
        g.fillStyle = halo;
        g.fillRect(0, 0, c.width, c.height);

        // delicate 4-point flare
        g.strokeStyle = `rgba(255,250,238,${(0.5 * alpha).toFixed(3)})`;
        g.lineWidth = Math.max(1, dpr);
        const spike = r * (5 + pulse * 3);
        g.beginPath();
        g.moveTo(cx - spike, cy); g.lineTo(cx + spike, cy);
        g.moveTo(cx, cy - spike); g.lineTo(cx, cy + spike);
        g.stroke();

        // bright core
        g.fillStyle = `rgba(255,253,246,${alpha.toFixed(3)})`;
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.fill();

        birthRaf = requestAnimationFrame(frame);
      };
      birthRaf = requestAnimationFrame(frame);
    } catch {
      /* the effect is decorative — never let it break the page */
    }
  }

  function stopBirthCanvas() {
    if (birthRaf) { cancelAnimationFrame(birthRaf); birthRaf = 0; }
    try {
      const c = document.getElementById('birthCanvas');
      if (c && c.width) c.getContext('2d').clearRect(0, 0, c.width, c.height);
    } catch { /* ignore */ }
  }

  function playBirth() {
    return new Promise((resolve) => {
      if (A.reduced.matches) { resolve(); return; } // simple, low-motion version
      if (birthRunning) { resolve(); return; }       // never play twice at once
      birthRunning = true;
      let finished = false;
      const timers = [];
      const finish = () => {
        if (finished) return;
        finished = true;
        birthRunning = false;
        timers.forEach(clearTimeout);
        stopBirthCanvas();
        birth.classList.remove('dark', 'star-on', 'star-off');
        birth.hidden = true;
        birth.setAttribute('aria-hidden', 'true');
        resolve();
      };
      try {
        birth.hidden = false;
        birth.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => birth.classList.add('dark')); // 1: fade out

        const tStarOn = BIRTH.fadeOut + BIRTH.hold;              // 4600
        const tStarOff = tStarOn + BIRTH.star;                   // 7600
        timers.push(setTimeout(() => {                           // 2: star appears
          birth.classList.add('star-on');
          startBirthCanvas(BIRTH.star);
        }, tStarOn));
        timers.push(setTimeout(() => {                           // 3: fade back in
          birth.classList.add('star-off');
          birth.classList.remove('dark');
        }, tStarOff));
        timers.push(setTimeout(finish, tStarOff + BIRTH.fadeIn)); // 4: done (≈9 s)
        timers.push(setTimeout(finish, BIRTH.safety));           // never trap the page
      } catch {
        finish();
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();

    const message = msgInput.value;
    const nickname = nickInput.value;

    if (!message.trim()) return showError('پیامت را بنویس؛ نمی‌تواند خالی باشد.');
    if ([...message].length > 200) return showError('پیام نباید بیشتر از ۲۰۰ حرف باشد.');
    if ([...nickname].length > 40) return showError('نامک نباید بیشتر از ۴۰ حرف باشد.');
    if (!consentInput.checked) return showError('برای انتشار، لطفاً موافقتت را تأیید کن.');

    submitBtn.disabled = true;
    submitBtn.textContent = 'در حال روشن کردن...';

    try {
      const res = await A.api('/api/messages', {
        method: 'POST',
        body: {
          message,
          nickname: nickname.trim() || null,
          consent: true,
          hp: hpInput.value,
          ts: formStartedAt,
        },
      });

      // publish instantly: the server already placed the star, so light it up
      // here and bump the counter without waiting for a refresh.
      // Guarded so a decorative failure can never break the submitted message.
      let bornId = null;
      try {
        if (res && res.status === 'approved') {
          bornId = res.id;
          A.rememberOwnStar(res.id); // my star → turquoise for this session
          if (res.star && typeof A.addStar === 'function') {
            A.addStar({ id: res.id, ...res.star });
          }
          if (typeof A.prependFeed === 'function') {
            A.prependFeed({
              id: res.id,
              message,
              nickname: nickname.trim() || null,
              created_at: Date.now(),
            });
          }
        }
      } catch { /* the sky/feed update is decorative — keep going */ }

      await playBirth();

      // once the overlay fades back in, the new star takes one delicate breath
      if (bornId !== null && !A.reduced.matches && typeof A.glowStar === 'function') {
        setTimeout(() => { try { A.glowStar(bornId); } catch { /* ignore */ } }, GLOW_DELAY);
      }

      form.hidden = true;
      successPanel.hidden = false;
      successPanel.scrollIntoView({ behavior: A.reduced.matches ? 'auto' : 'smooth', block: 'center' });
    } catch (err) {
      showError(err.message);
      submitBtn.disabled = false;
      submitBtn.textContent = submitLabel;
    }
  });

  $('#writeAnother').addEventListener('click', () => {
    form.reset();
    updateCount();
    clearError();
    successPanel.hidden = true;
    form.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = submitLabel;
    msgInput.focus();
  });

  /* ----------------------- community messages ------------------- */

  const grid = $('#msgGrid');
  const empty = $('#msgEmpty');
  const moreWrap = $('#msgMore');
  const loadMoreBtn = $('#loadMoreBtn');
  const pageInfo = $('#msgPageInfo');
  const searchInput = $('#msgSearch');

  const feed = { page: 1, pages: 1, total: 0, q: '', loading: false, seeded: false };

  function cardEl(item) {
    const card = document.createElement('article');
    card.className = 'msg-card';

    const star = document.createElement('span');
    star.className = 'msg-card__star';
    star.setAttribute('aria-hidden', 'true');
    star.textContent = '✦';

    const text = document.createElement('p');
    text.className = 'msg-card__text';
    text.textContent = item.message;

    const meta = document.createElement('footer');
    meta.className = 'msg-card__meta';
    const nick = document.createElement('span');
    nick.className = 'nick';
    nick.textContent = item.nickname ? item.nickname : 'یک فرزند';
    const time = document.createElement('time');
    time.textContent = A.fmtDate(item.created_at);
    meta.append(nick, time);

    card.append(star, text, meta);
    return card;
  }

  async function loadFeed({ reset } = {}) {
    if (feed.loading) return;
    feed.loading = true;
    if (reset) {
      grid.innerHTML = '';
      feed.page = 1;
      for (let i = 0; i < 6; i++) {
        const sk = document.createElement('div');
        sk.className = 'msg-skeleton';
        grid.appendChild(sk);
      }
    }
    try {
      const params = new URLSearchParams({ page: String(feed.page), limit: '12' });
      if (feed.q) params.set('q', feed.q);
      const data = await A.api('/api/messages?' + params);

      if (reset) grid.innerHTML = '';
      feed.total = data.total;
      feed.pages = data.pages;
      feed.page = data.page;

      data.items.forEach((item, i) => {
        const el = cardEl(item);
        if (!A.reduced.matches) el.style.animationDelay = Math.min(i * 0.05, 0.3) + 's';
        grid.appendChild(el);
      });

      empty.hidden = feed.total !== 0;
      empty.textContent = feed.q ? 'ستاره‌ای با این جستجو پیدا نشد.' : 'هنوز ستاره‌ای در این آسمان نیست. اولین نفری باش که می‌درخشد.';

      const shown = grid.children.length;
      moreWrap.hidden = shown >= feed.total;
      pageInfo.textContent = `${A.fa(shown)} پیام از ${A.fa(feed.total)}`;
    } catch (err) {
      empty.hidden = false;
      empty.textContent = 'خطایی در بارگذاری پیام‌ها رخ داد.';
      moreWrap.hidden = true;
    } finally {
      feed.loading = false;
      if (reset) grid.querySelectorAll('.msg-skeleton').forEach((el) => el.remove());
    }
  }

  /** Show a just-published message at the top of the feed (no refetch). */
  A.prependFeed = function prependFeed(item) {
    if (feed.loading || feed.q || !item || !item.message) return;
    const el = cardEl(item);
    grid.prepend(el);
    empty.hidden = true;
    feed.total += 1;
    const shown = grid.children.length;
    moreWrap.hidden = shown >= feed.total;
    pageInfo.textContent = `${A.fa(shown)} پیام از ${A.fa(feed.total)}`;
  };

  loadMoreBtn.addEventListener('click', () => {
    feed.page += 1;
    loadFeed({}).then(() => {
      const cards = $$('.msg-card', grid);
      const last = cards[Math.max(0, cards.length - 12)];
      if (last) last.scrollIntoView({ behavior: A.reduced.matches ? 'auto' : 'smooth', block: 'center' });
    });
  });

  let searchTimer = 0;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const v = searchInput.value.trim();
      feed.q = [...v].length >= 2 || v === '' ? v : feed.q;
      if ([...v].length >= 2 || v === '') {
        feed.q = v;
        loadFeed({ reset: true });
      }
    }, 380);
  });

  $('#randomMsgBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const item = await A.api('/api/messages/random');
      A.openMessage(item);
    } catch (err) {
      empty.hidden = false;
      empty.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  loadFeed({ reset: true });

  /* --------------------------- footer year ---------------------- */

  const yearEl = $('#footYear');
  if (yearEl) {
    try {
      yearEl.textContent = new Date().toLocaleDateString('fa-IR', { year: 'numeric' });
    } catch { /* keep fallback */ }
  }
})();
