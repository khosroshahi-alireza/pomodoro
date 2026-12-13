(() => {
  // ---------- Supabase config (public, safe to expose; data is protected by RLS) ----------
  const SUPABASE_URL = 'https://tyyujvhoeoyirglluhfz.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_rZTytzzsRNfnKurnY5l81g_5QcuDYjn';
  const TABLE = 'pomodoro_data';
  // usernames are mapped to a synthetic e-mail because Supabase auth is e-mail based
  const EMAIL_DOMAIN = 'pomodoro-app.com';

  const $ = (id) => document.getElementById(id);
  const msg = (t, ok = false) => { $('authMsg').textContent = t; $('authMsg').className = 'msg' + (ok ? ' ok' : ''); };

  // register the service worker (enables install + iOS web-app notifications) — only over http(s)
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }

  if (!window.supabase || SUPABASE_URL.startsWith('YOUR_')) {
    msg('اتصال به سرور برقرار نشد.');
    $('authGo').disabled = true; $('landing').classList.remove('pre'); $('auth').classList.remove('pre'); $('landing').classList.add('gone');
    return;
  }
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // ----- theme preview before logging in (remembered for the landing + auth screens) -----
  const isDark = () => document.body.classList.contains('dark');
  const paintThemeIcon = () => {
    const sun = document.querySelector('#landTheme .th-sun'), moon = document.querySelector('#landTheme .th-moon');
    if (sun) sun.style.display = isDark() ? '' : 'none';
    if (moon) moon.style.display = isDark() ? 'none' : '';
  };
  let themePref = null;
  try { themePref = localStorage.getItem('pomo-theme-pref'); } catch {}
  if (themePref === 'dark' || (!themePref && matchMedia('(prefers-color-scheme: dark)').matches)) document.body.classList.add('dark');
  paintThemeIcon();
  $('landTheme').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const apply = () => {
      const next = isDark() ? 'light' : 'dark';
      document.body.classList.toggle('dark', next === 'dark');
      try { localStorage.setItem('pomo-theme-pref', next); } catch {}
      paintThemeIcon();
    };
    if (window.revealTheme) window.revealTheme(apply, r.left + r.width / 2, r.top + r.height / 2); else apply();
  };

  // ----- landing: feature preview switcher (auto-rotating, pauses on hover) -----
  const pvTabs = $('pvTabs');
  if (pvTabs) {
    const btns = [...pvTabs.querySelectorAll('button')];
    const scr = [...document.querySelectorAll('#landing .scr')];
    const ind = pvTabs.querySelector('.pv-ind'), prog = pvTabs.querySelector('.pv-prog');
    const heat = document.querySelector('#landing .miniheat');
    if (heat) heat.innerHTML = Array.from({ length: 28 }, (_, i) => `<s data-l="${[0, 1, 2, 3, 1, 0, 2, 3, 2, 1][i % 10]}"></s>`).join('');
    let vi = 0, vt = null, paused = false;
    const movePv = () => {
      const on = btns[vi];
      if (!on || !on.offsetWidth) return;
      ind.style.width = on.offsetWidth + 'px';
      ind.style.transform = `translateX(${on.offsetLeft}px)`;
    };
    const show = (i) => {
      vi = (i + btns.length) % btns.length;
      btns.forEach((b, j) => b.classList.toggle('on', j === vi));
      scr.forEach((s, j) => s.classList.toggle('on', j === vi));
      movePv();
      clearTimeout(vt);
      prog.classList.remove('go'); void prog.offsetWidth;
      if (!paused) { prog.classList.add('go'); vt = setTimeout(() => show(vi + 1), 4800); }
    };
    const shot = document.querySelector('#landing .shot');
    shot.addEventListener('mouseenter', () => { paused = true; clearTimeout(vt); prog.classList.remove('go'); });
    shot.addEventListener('mouseleave', () => { paused = false; show(vi); });
    btns.forEach((b, j) => b.onclick = () => show(j));
    const start = () => show(vi);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(start); else setTimeout(start, 80);
    window.addEventListener('resize', movePv);
  }

  // ----- landing motion: scroll progress + sticky nav + reveal-on-scroll + counters -----
  const landing = $('landing');
  const spBar = $('spBar');
  const nav = document.querySelector('#landing nav');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) landing.classList.add('js-reveal');
  const toFa = (n) => String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
  let ticking = false;
  const runCount = (el) => {
    const target = +el.dataset.count; if (!isFinite(target)) return;
    const dur = 1200, t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - p, 3); el.textContent = toFa(Math.round(target * e)); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  const revs = [...document.querySelectorAll('#landing [data-reveal]')];
  const revealCheck = () => {
    const vh = landing.clientHeight || innerHeight;
    revs.forEach((el) => {
      if (el._in) return;
      const r = el.getBoundingClientRect();
      if (r.top < vh * 0.92 && r.bottom > -20) {
        el._in = true; el.classList.add('in');
        el.querySelectorAll('[data-count]').forEach(runCount);
      }
    });
  };
  const onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const st = landing.scrollTop, max = landing.scrollHeight - landing.clientHeight;
      if (spBar) spBar.style.width = (max > 0 ? (st / max) * 100 : 0) + '%';
      if (nav) nav.classList.toggle('scrolled', st > 24);
      if (reduce) { revs.forEach((el) => { if (!el._in) { el._in = true; el.classList.add('in'); el.querySelectorAll('[data-count]').forEach((c) => { c.textContent = toFa(+c.dataset.count); }); } }); }
      else revealCheck();
    });
  };
  landing.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();
  // safety net: never leave content hidden if something prevents the scroll handler
  setTimeout(() => { revs.forEach((el) => { if (!el._in) { el._in = true; el.classList.add('in'); el.querySelectorAll('[data-count]').forEach(runCount); } }); }, 2600);

  // ----- tabs -----
  let mode = 'login';
  const AUTH_TXT = {
    login: { title: 'ورود به پومودورو', sub: 'کارها، آمار و تایمر جاری‌ات روی همه دستگاه‌هاست.', go: 'ورود', ok: 'ورود موفق' },
    signup: { title: 'حساب بساز', sub: 'یک نام کاربری و رمز انتخاب کن؛ ایمیل لازم نیست.', go: 'ساخت حساب', ok: 'حساب ساخته شد' }
  };
  const setAuthMode = (m) => {
    mode = m;
    document.querySelectorAll('[data-auth]').forEach(x => x.classList.toggle('on', x.dataset.auth === m));
    $('authTabs').classList.toggle('su', m === 'signup');
    $('authTitle').textContent = AUTH_TXT[m].title;
    $('authSub').textContent = AUTH_TXT[m].sub;
    $('authGo').querySelector('.lb').textContent = AUTH_TXT[m].go;
    $('authOkTxt').textContent = AUTH_TXT[m].ok;
    $('authPass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    msg('');
    document.querySelector('#auth .box').classList.remove('err');
  };
  document.querySelectorAll('[data-auth]').forEach(b => b.onclick = () => setAuthMode(b.dataset.auth));

  // ----- show / hide password -----
  $('pwEye').onclick = () => {
    const inp = $('authPass'), show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('pwEye').querySelector('.e-show').style.display = show ? 'none' : '';
    $('pwEye').querySelector('.e-hide').style.display = show ? '' : 'none';
    inp.focus();
  };

  // ----- click anywhere in a field → focus THAT field; click the backdrop → first empty -----
  const firstEmpty = () => { const u = $('authUser'), p = $('authPass'); return !u.value ? u : (!p.value ? p : null); };
  document.querySelectorAll('#auth .fld').forEach((fld) => {
    fld.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;          // let the eye toggle work
      const inp = fld.querySelector('input');
      if (inp && document.activeElement !== inp) { e.preventDefault(); inp.focus(); }
    });
  });
  $('auth').addEventListener('click', (e) => {
    if (e.target.closest('.box')) return;
    const t = firstEmpty(); if (t) t.focus();
  });

  const toEmail = (u) => `${u.trim().toLowerCase()}@${EMAIL_DOMAIN}`;
  const errText = (e) => {
    const m = (e && e.message || '').toLowerCase();
    if (m.includes('invalid login')) return 'نام کاربری یا رمز عبور اشتباه است.';
    if (m.includes('already registered') || m.includes('already exists')) return 'این نام کاربری قبلاً گرفته شده.';
    if (m.includes('password')) return 'رمز عبور باید حداقل ۶ کاراکتر باشد.';
    if (m.includes('rate limit')) return 'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن.';
    if (m.includes('fetch') || m.includes('network')) return 'اتصال اینترنت را بررسی کن.';
    return 'خطا: ' + (e && e.message || 'نامشخص');
  };

  const setGo = (cls) => { const g = $('authGo'); g.classList.remove('load', 'ok'); if (cls) g.classList.add(cls); };
  $('authForm').onsubmit = async (e) => {
    e.preventDefault();
    const u = $('authUser').value, p = $('authPass').value, box = document.querySelector('#auth .box');
    box.classList.remove('err');
    $('authGo').disabled = true; setGo('load');
    msg(mode === 'login' ? 'در حال ورود…' : 'در حال ساخت حساب…', true);
    let text = '';
    try {
      const fn = mode === 'login' ? sb.auth.signInWithPassword : sb.auth.signUp;
      const { data, error } = await fn.call(sb.auth, { email: toEmail(u), password: p });
      if (error) throw error;
      if (!data.session) throw new Error('حساب ساخته شد ولی تأیید ایمیل در Supabase فعال است.');
      setGo('ok'); msg('', true);
      await new Promise((r) => setTimeout(r, 560));
      await boot(data.session, true);
    } catch (err) {
      text = errText(err); setGo(''); msg(text);
      void box.offsetWidth; box.classList.add('err');
      document.querySelectorAll('#auth .fld').forEach(f => f.classList.remove('bad'));
      const bad = /رمز/.test(text) ? $('authPass') : $('authUser');
      bad.closest('.fld').classList.add('bad');
      try { bad.focus(); } catch {}
    } finally {
      $('authGo').disabled = false;
      setTimeout(() => setGo(''), 900);
    }
  };

  // ----- server clock: devices never trust their own wall clock -----
  // The timer is stored as an absolute "endAt" instant. If each device computes it with its own
  // clock, a phone that is 4s ahead shows a timer that is 4s short on the laptop.
  // Supabase exposes a readable `date` response header on the REST API, so we measure
  // (serverTime - localTime) from a real request and reuse that offset everywhere.
  let clockOffset = 0, clockRtt = 0, calPromise = null, accessToken = null;
  const clockUrl = SUPABASE_URL + '/rest/v1/' + TABLE + '?select=user_id&limit=1';
  async function sample() {
    for (const method of ['HEAD', 'GET']) {
      try {
        const t0 = Date.now();
        const res = await fetch(clockUrl, {
          method, cache: 'no-store',
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + (accessToken || SUPABASE_ANON_KEY) }
        });
        const t1 = Date.now();
        const h = res.headers.get('date');
        if (!h) continue;
        const server = Date.parse(h);
        if (!isFinite(server)) continue;
        // HTTP dates are truncated to the second → aim at the middle of that second
        return { off: server + 500 - (t0 + t1) / 2, rtt: t1 - t0 };
      } catch {}
    }
    return null;
  }
  async function calibrate() {
    if (calPromise) return calPromise;
    calPromise = (async () => {
      const s = [];
      for (let i = 0; i < 3; i++) { const v = await sample(); if (v) { s.push(v.off); clockRtt = v.rtt; } }
      if (s.length) { s.sort((a, b) => a - b); clockOffset = Math.round(s[s.length >> 1]); }
      calPromise = null;
      return clockOffset;
    })();
    // never let a dead network block the login flow
    return Promise.race([calPromise, new Promise((r) => setTimeout(() => r(clockOffset), 6000))]);
  }
  const serverNow = () => Date.now() + clockOffset;

  // ----- cloud save (debounced) + live pull from other devices -----
  let started = false;
  async function boot(session, fresh) {
    if (started) return;
    const uid = session.user.id;
    accessToken = session.access_token || null;
    msg('در حال بارگذاری داده‌ها...', true);
    await calibrate();
    const { data: row, error } = await sb.from(TABLE).select('data').eq('user_id', uid).maybeSingle();
    if (error) { msg(errText(error)); return; }

    let timer = null, pending = null;
    let lastRemote = (row && row.data && row.data.savedAt) || 0;
    const flush = async () => {
      if (!pending) return;
      const data = pending; pending = null;
      const { error } = await sb.from(TABLE).upsert({ user_id: uid, data, updated_at: new Date().toISOString() });
      if (error) console.warn('cloud save failed', error);
      else lastRemote = Math.max(lastRemote, data.savedAt || 0);
    };
    const save = (state) => {
      pending = JSON.parse(JSON.stringify(state));
      clearTimeout(timer); timer = setTimeout(flush, 400);
    };

    let remoteCb = null;
    const pull = async (force) => {
      if (!force && (pending || document.hidden)) return;
      const { data, error } = await sb.from(TABLE).select('data').eq('user_id', uid).maybeSingle();
      if (error || !data || !data.data) return 0;
      const rs = data.data.savedAt || 0;
      if (rs > lastRemote) { lastRemote = rs; if (remoteCb) remoteCb(data.data); }
      return rs;
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flush(); else { calibrate(); pull(); }
    });
    window.addEventListener('focus', pull);
    window.addEventListener('pagehide', flush);
    setInterval(() => { if (!document.hidden) pull(); }, 4000);
    setInterval(calibrate, 300000);


    started = true;
    $('auth').classList.add('hidden'); $('landing').classList.add('gone');
    document.body.classList.remove('locked');
    window.startPomodoro({
      uid, data: row ? row.data : null, save, fresh: !!fresh,
      clock: () => ({ off: clockOffset, rtt: clockRtt }),
      resync: async () => { await calibrate(); await flush(); await pull(true); return { off: clockOffset, rtt: clockRtt }; },
      onRemote: (cb) => { remoteCb = cb; }
    });

    $('logoutBtn').onclick = async () => {
      if (!confirm('از حساب خارج شوی؟')) return;
      clearTimeout(timer); await flush();
      try { localStorage.removeItem('minimal-pomodoro-v1:' + uid); } catch {}
      await sb.auth.signOut();
      location.reload();
    };
  }

  // already logged in?
  const open = (m) => {
    const b = document.querySelector(`[data-auth="${m}"]`); if (b) b.click();
    $('landing').classList.add('gone'); $('auth').classList.remove('pre');
    setTimeout(() => $('authUser').focus(), 500);
  };
  document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => open(b.dataset.open));
  sb.auth.getSession().then(({ data }) => {
    if (data.session) boot(data.session); else $('landing').classList.remove('pre');
  }).catch(() => $('landing').classList.remove('pre'));
})();
