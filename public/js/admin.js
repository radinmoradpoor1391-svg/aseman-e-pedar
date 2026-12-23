/* ============================================================
   آسمان پدر — admin.js
   Moderation dashboard: login, stats, filter/search, approve,
   reject, delete. No polling — refresh is manual.
   ============================================================ */

(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const faNum = new Intl.NumberFormat('fa-IR');
  const fa = (n) => faNum.format(n);

  const loginView = $('#loginView');
  const dashView = $('#dashView');
  const loginForm = $('#loginForm');
  const loginErr = $('#loginErr');
  const loginBtn = $('#loginBtn');
  const pwInput = $('#pwInput');

  const statsRow = $('#statsRow');
  const adminList = $('#adminList');
  const pager = $('#pager');
  const pageInfo = $('#pageInfo');
  const prevBtn = $('#prevBtn');
  const nextBtn = $('#nextBtn');
  const searchInput = $('#adminSearch');
  const pushBtn = $('#pushBtn');
  const pushStatus = $('#pushStatus');

  const state = { status: 'all', q: '', page: 1, pages: 1, busy: false };

  const STATUS_FA = { pending: 'در انتظار', approved: 'منتشر شده', rejected: 'حذف شده از آسمان' };

  function csrf() {
    const m = document.cookie.match(/(?:^|;\s*)sky_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json' };
    const method = opts.method || 'GET';
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = csrf();
    } else if (method !== 'GET') {
      headers['X-CSRF-Token'] = csrf();
    }
    const res = await fetch(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    let data = null;
    try { data = await res.json(); } catch { /* noop */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'خطایی رخ داد.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch {
      return '';
    }
  }

  /* ---------------------------- login --------------------------- */

  async function showDashboard() {
    loginView.hidden = true;
    dashView.hidden = false;
    await Promise.all([loadStats(), loadList()]);
    refreshPushState();
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginErr.hidden = true;
    loginBtn.disabled = true;
    loginBtn.textContent = 'در حال ورود...';
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: pwInput.value } });
      pwInput.value = '';
      await showDashboard();
    } catch (err) {
      loginErr.textContent = err.status === 429 ? err.message : 'رمز عبور نادرست است.';
      loginErr.hidden = false;
      pwInput.focus();
      pwInput.select();
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = 'ورود';
    }
  });

  /* ---------------------------- stats --------------------------- */

  async function loadStats() {
    try {
      const s = await api('/api/admin/stats');
      const cards = [
        { cls: 'pending', label: 'در انتظار بررسی', value: s.pending },
        { cls: 'approved', label: 'ستاره‌های روشن (در آسمان)', value: s.approved },
        { cls: 'rejected', label: 'حذف‌شده از آسمان', value: s.rejected },
        { cls: '', label: 'ثبت‌شده در ۲۴ ساعت گذشته', value: s.last24h },
      ];
      statsRow.innerHTML = '';
      for (const c of cards) {
        const el = document.createElement('div');
        el.className = 'stat' + (c.cls ? ' stat--' + c.cls : '');
        const label = document.createElement('div');
        label.className = 'stat-label';
        label.textContent = c.label;
        const value = document.createElement('div');
        value.className = 'stat-value';
        value.textContent = fa(c.value);
        el.append(label, value);
        statsRow.appendChild(el);
      }
    } catch {
      /* session expired — handled by loadList 401 */
    }
  }

  /* ----------------------------- list --------------------------- */

  function handle401(err) {
    if (err.status === 401) {
      dashView.hidden = true;
      loginView.hidden = false;
      pwInput.focus();
      return true;
    }
    return false;
  }

  function rowEl(item) {
    const row = document.createElement('div');
    row.className = 'row';

    const main = document.createElement('div');
    main.className = 'row-main';

    const text = document.createElement('p');
    text.className = 'row-text';
    text.textContent = item.message;

    const meta = document.createElement('div');
    meta.className = 'row-meta';

    const chip = document.createElement('span');
    chip.className = 'chip chip-' + item.status;
    chip.textContent = STATUS_FA[item.status] || item.status;

    const nick = document.createElement('span');
    nick.textContent = item.nickname ? item.nickname : 'بدون نامک';

    const date = document.createElement('time');
    date.textContent = fmtDate(item.created_at);

    const id = document.createElement('span');
    id.className = 'row-id';
    id.textContent = '#' + item.id;

    meta.append(chip, nick, date, id);
    main.append(text, meta);

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    const mkBtn = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn-ghost btn-sm ' + cls;
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };

    if (item.status !== 'approved') {
      actions.appendChild(mkBtn('تأیید ★', 'act-approve', () => act(item.id, 'approve')));
    }
    if (item.status !== 'rejected') {
      actions.appendChild(mkBtn('رد', 'act-reject', () => act(item.id, 'reject')));
    }
    actions.appendChild(mkBtn('حذف', 'act-delete', () => {
      if (confirm('این پیام برای همیشه حذف شود؟')) act(item.id, 'delete');
    }));

    row.append(main, actions);
    return row;
  }

  async function loadList() {
    if (state.busy) return;
    state.busy = true;
    adminList.innerHTML = '<p class="list-loading">در حال بارگذاری...</p>';
    try {
      const params = new URLSearchParams({
        status: state.status,
        page: String(state.page),
        limit: '20',
      });
      if (state.q) params.set('q', state.q);
      const data = await api('/api/admin/messages?' + params);

      state.page = data.page;
      state.pages = data.pages;

      adminList.innerHTML = '';
      if (!data.items.length) {
        const empty = document.createElement('p');
        empty.className = 'list-empty';
        empty.textContent = state.q ? 'پیامی با این جستجو پیدا نشد.' : 'اینجا چیزی برای بررسی نیست.';
        adminList.appendChild(empty);
      } else {
        for (const item of data.items) adminList.appendChild(rowEl(item));
      }

      pager.hidden = data.pages <= 1;
      pageInfo.textContent = `صفحه ${fa(data.page)} از ${fa(data.pages)} — ${fa(data.total)} پیام`;
      prevBtn.disabled = data.page <= 1;
      nextBtn.disabled = data.page >= data.pages;
    } catch (err) {
      if (!handle401(err)) {
        adminList.innerHTML = '<p class="list-empty">خطا در بارگذاری. دکمه تازه‌سازی را بزنید.</p>';
      }
    } finally {
      state.busy = false;
    }
  }

  async function act(id, action) {
    try {
      if (action === 'delete') await api('/api/admin/messages/' + id, { method: 'DELETE' });
      else await api(`/api/admin/messages/${id}/${action}`, { method: 'POST', body: {} });
      await Promise.all([loadStats(), loadList()]);
    } catch (err) {
      if (!handle401(err)) alert(err.message);
    }
  }

  /* --------------------------- controls ------------------------- */

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-selected', String(t === tab));
      });
      state.status = tab.dataset.status;
      state.page = 1;
      loadList();
    });
  });

  let searchTimer = 0;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = searchInput.value.trim();
      state.page = 1;
      loadList();
    }, 380);
  });

  prevBtn.addEventListener('click', () => { if (state.page > 1) { state.page -= 1; loadList(); } });
  nextBtn.addEventListener('click', () => { if (state.page < state.pages) { state.page += 1; loadList(); } });

  $('#refreshBtn').addEventListener('click', () => Promise.all([loadStats(), loadList()]));

  /* ------------------- browser notifications (Web Push) ---------- */

  const pushSupported =
    'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;

  function setPushStatus(text, cls) {
    if (!pushStatus) return;
    pushStatus.textContent = text || '';
    pushStatus.hidden = !text;
    pushStatus.className = 'push-status' + (cls ? ' push-status--' + cls : '');
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  /** Reflect the current permission/subscription state in the toolbar. */
  async function refreshPushState() {
    if (!pushBtn) return;
    if (!pushSupported) {
      pushBtn.hidden = true;
      setPushStatus('این مرورگر از اعلان‌ها پشتیبانی نمی‌کند.', 'warn');
      return;
    }
    if (Notification.permission === 'denied') {
      pushBtn.hidden = true;
      setPushStatus('اعلان‌ها در این مرورگر مسدود شده‌اند؛ برای فعال‌سازی از تنظیمات مرورگر اجازه دهید.', 'warn');
      return;
    }
    if (Notification.permission === 'granted') {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          pushBtn.hidden = false;
          pushBtn.disabled = false;
          pushBtn.textContent = 'غیرفعال‌سازی اعلان‌های مرورگر';
          setPushStatus('اعلان‌های مرورگر فعال است ✓', 'ok');
          return;
        }
      } catch { /* fall through to the activate button */ }
      pushBtn.hidden = false;
      pushBtn.disabled = false;
      pushBtn.textContent = 'فعال‌سازی اعلان‌های مرورگر';
      setPushStatus('مجوز داده شده؛ هنوز اشتراکی ثبت نشده است.', '');
      return;
    }
    pushBtn.hidden = false;
    pushBtn.disabled = false;
    pushBtn.textContent = 'فعال‌سازی اعلان‌های مرورگر';
    setPushStatus('', '');
  }

  if (pushBtn) {
    pushBtn.addEventListener('click', async () => {
      pushBtn.disabled = true;
      try {
        // already subscribed → turn notifications off again
        if (pushSupported && Notification.permission === 'granted') {
          const existingReg = await navigator.serviceWorker.getRegistration();
          const existing = existingReg && (await existingReg.pushManager.getSubscription());
          if (existing) {
            const endpoint = existing.endpoint;
            await existing.unsubscribe();
            await api('/api/admin/push/unsubscribe', { method: 'POST', body: { endpoint } });
            pushBtn.textContent = 'فعال‌سازی اعلان‌های مرورگر';
            setPushStatus('اعلان‌ها غیرفعال شد.', '');
            return;
          }
        }

        if (!pushSupported) {
          setPushStatus('این مرورگر از اعلان‌ها پشتیبانی نمی‌کند.', 'warn');
          return;
        }

        // permission is requested first, directly from this click (user gesture)
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          setPushStatus('اعلان‌ها فعال نشدند؛ مجوز لازم داده نشد.', 'warn');
          return;
        }

        const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
        await navigator.serviceWorker.ready;

        const cfg = await api('/api/admin/push/config');
        const subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
        });

        await api('/api/admin/push/subscribe', {
          method: 'POST',
          body: subscription.toJSON(),
        });

        pushBtn.textContent = 'غیرفعال‌سازی اعلان‌های مرورگر';
        setPushStatus('اعلان‌های مرورگر فعال شد ✓ از این پس هر پیام جدید به شما اطلاع می‌دهد.', 'ok');
      } catch (err) {
        setPushStatus('فعال‌سازی اعلان‌ها ممکن نشد: ' + (err && err.message ? err.message : 'خطای ناشناخته'), 'warn');
        pushBtn.textContent = 'فعال‌سازی اعلان‌های مرورگر';
      } finally {
        pushBtn.disabled = false;
      }
    });
  }

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST', body: {} }); } catch { /* noop */ }
    dashView.hidden = true;
    loginView.hidden = false;
    setPushStatus('', '');
    pwInput.focus();
  });

  /* --------------------- session bootstrap ---------------------- */

  // /admin#messages → jump to the newest messages (used by notification clicks)
  function handleHash() {
    if (location.hash !== '#messages') return;
    state.status = 'all';
    state.page = 1;
    document.querySelectorAll('.tab').forEach((t) => {
      const active = t.dataset.status === 'all';
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    loadList();
    const panel = document.querySelector('.panel');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  window.addEventListener('hashchange', handleHash);

  (async function init() {
    try {
      await api('/api/admin/me');
      await showDashboard();
      handleHash();
      refreshPushState();
    } catch {
      loginView.hidden = false;
      pwInput.focus();
    }
  })();
})();
