import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';
import { $, setCloud, initStore } from './state';
import { t } from './i18n';
import { startApp } from './ui';
import { applyLandingI18n } from './landing';
import type { Cloud, State } from './types';

// ---------- Supabase config (public, safe to expose; data is protected by RLS) ----------
const SUPABASE_URL = 'https://tyyujvhoeoyirglluhfz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_rZTytzzsRNfnKurnY5l81g_5QcuDYjn';
const TABLE = 'pomodoro_data';
// usernames are mapped to a synthetic e-mail because Supabase auth is e-mail based
const EMAIL_DOMAIN = 'pomodoro-app.com';

let sb: SupabaseClient;
const msg = (text: string, ok = false): void => { $('authMsg').textContent = text; $('authMsg').className = 'msg' + (ok ? ' ok' : ''); };

const toEmail = (u: string): string => `${u.trim().toLowerCase()}@${EMAIL_DOMAIN}`;
const errText = (e: { message?: string } | null): string => {
  const m = (e && e.message || '').toLowerCase();
  if (m.includes('invalid login')) return t('auth.errBadLogin');
  if (m.includes('already registered') || m.includes('already exists')) return t('auth.errExists');
  if (m.includes('password')) return t('auth.errPass');
  if (m.includes('rate limit')) return t('auth.errRate');
  if (m.includes('fetch') || m.includes('network')) return t('auth.errNetwork');
  return t('auth.errGeneric', { msg: e && e.message || 'unknown' });
};

// ----- server clock: devices never trust their own wall clock -----
// The timer is stored as an absolute "endAt" instant. If each device computes it with its own
// clock, a phone that is 4s ahead shows a timer that is 4s short on the laptop.
// Supabase exposes a readable `date` response header on the REST API, so we measure
// (serverTime - localTime) from a real request and reuse that offset everywhere.
let clockOffset = 0, clockRtt = 0, calPromise: Promise<number> | null = null, accessToken: string | null = null;
const clockUrl = SUPABASE_URL + '/rest/v1/' + TABLE + '?select=user_id&limit=1';
async function sample(): Promise<{ off: number; rtt: number } | null> {
  for (const method of ['HEAD', 'GET']) {
    try {
      const t0 = Date.now();
      const res = await fetch(clockUrl, {
        method, cache: 'no-store',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + (accessToken || SUPABASE_ANON_KEY) },
      });
      const t1 = Date.now();
      const h = res.headers.get('date');
      if (!h) continue;
      const server = Date.parse(h);
      if (!isFinite(server)) continue;
      // HTTP dates are truncated to the second → aim at the middle of that second
      return { off: server + 500 - (t0 + t1) / 2, rtt: t1 - t0 };
    } catch { /* try next */ }
  }
  return null;
}
async function calibrate(): Promise<number> {
  if (calPromise) return calPromise;
  calPromise = (async () => {
    const s: number[] = [];
    for (let i = 0; i < 3; i++) { const v = await sample(); if (v) { s.push(v.off); clockRtt = v.rtt; } }
    if (s.length) { s.sort((a, b) => a - b); clockOffset = Math.round(s[s.length >> 1]); }
    calPromise = null;
    return clockOffset;
  })();
  return Promise.race([calPromise, new Promise<number>((r) => setTimeout(() => r(clockOffset), 6000))]);
}
const serverNow = (): number => Date.now() + clockOffset;

let started = false;
async function boot(session: Session, fresh: boolean): Promise<void> {
  if (started) return;
  const uid = session.user.id;
  accessToken = session.access_token || null;
  msg(t('auth.loading'), true);
  await calibrate();
  const { data: row, error } = await sb.from(TABLE).select('data').eq('user_id', uid).maybeSingle();
  if (error) { msg(errText(error)); return; }
  const initial = (row && row.data) ? (row.data as State & { savedAt?: number }) : null;

  let timer: ReturnType<typeof setTimeout> | null = null, pending: State | null = null;
  let lastRemote = (initial && initial.savedAt) || 0;
  const flush = async (): Promise<void> => {
    if (!pending) return;
    const data = pending; pending = null;
    const { error: e } = await sb.from(TABLE).upsert({ user_id: uid, data, updated_at: new Date().toISOString() });
    if (e) console.warn('cloud save failed', e);
    else lastRemote = Math.max(lastRemote, data.savedAt || 0);
  };
  const save = (state: State): void => {
    pending = JSON.parse(JSON.stringify(state));
    if (timer) clearTimeout(timer); timer = setTimeout(flush, 400);
  };

  let remoteCb: ((remote: State) => void) | null = null;
  const pull = async (force?: boolean): Promise<number> => {
    if (!force && (pending || document.hidden)) return 0;
    const { data, error: e } = await sb.from(TABLE).select('data').eq('user_id', uid).maybeSingle();
    if (e || !data || !data.data) return 0;
    const rs = (data.data as State).savedAt || 0;
    if (rs > lastRemote) { lastRemote = rs; if (remoteCb) remoteCb(data.data as State); }
    return rs;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush(); else { calibrate(); pull(); }
  });
  window.addEventListener('focus', () => void pull());
  window.addEventListener('pagehide', () => void flush());
  setInterval(() => { if (!document.hidden) void pull(); }, 4000);
  setInterval(() => void calibrate(), 300000);

  started = true;
  $('auth').classList.add('hidden'); $('landing').classList.add('gone');
  document.body.classList.remove('locked');

  const cloud: Cloud = {
    uid, data: initial, fresh: !!fresh, save,
    now: serverNow,
    clock: () => ({ off: clockOffset, rtt: clockRtt }),
    resync: async () => { await calibrate(); await flush(); await pull(true); return { off: clockOffset, rtt: clockRtt }; },
    onRemote: (cb) => { remoteCb = cb; },
  };
  setCloud(cloud);
  initStore(uid, initial);
  startApp(cloud);
}

export function initAuth(): void {
  // register the service worker (enables install + iOS web-app notifications) — only over http(s)
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* ignore */ }); });
  }

  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // ----- theme quick toggle on the landing header (already handled in landing init) -----

  // ----- tabs -----
  let mode: 'login' | 'signup' = 'login';
  const setAuthMode = (m: 'login' | 'signup'): void => {
    mode = m;
    document.querySelectorAll<HTMLElement>('[data-auth]').forEach((x) => x.classList.toggle('on', x.dataset.auth === m));
    $('authTabs').classList.toggle('su', m === 'signup');
    $('authTitle').textContent = m === 'login' ? t('auth.loginTitle') : t('auth.signupTitle');
    $('authSub').textContent = m === 'login' ? t('auth.loginSub') : t('auth.signupSub');
    $('authGo').querySelector('.lb')!.textContent = m === 'login' ? t('auth.goLogin') : t('auth.goSignup');
    $('authOkTxt').textContent = m === 'login' ? t('auth.okLogin') : t('auth.okSignup');
    ($('authPass') as HTMLInputElement).autocomplete = m === 'login' ? 'current-password' : 'new-password';
    msg('');
    document.querySelector('#auth .box')!.classList.remove('err');
    applyLandingI18n();
  };
  document.querySelectorAll<HTMLElement>('[data-auth]').forEach((b) => b.onclick = () => setAuthMode(b.dataset.auth as 'login' | 'signup'));

  // ----- show / hide password -----
  $('pwEye').onclick = () => {
    const inp = $('authPass') as HTMLInputElement, show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    ($('pwEye').querySelector('.e-show') as HTMLElement).style.display = show ? 'none' : '';
    ($('pwEye').querySelector('.e-hide') as HTMLElement).style.display = show ? '' : 'none';
    inp.focus();
  };

  // ----- click the empty part of a field → focus THAT field (caret placement intact) -----
  const firstEmpty = (): HTMLInputElement | null => { const u = $('authUser') as HTMLInputElement, p = $('authPass') as HTMLInputElement; return !u.value ? u : (!p.value ? p : null); };
  document.querySelectorAll('#auth .fld').forEach((fld) => {
    fld.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('input, button, label')) return;   // native focus/caret stays intact
      const inp = (fld as HTMLElement).querySelector('input'); if (inp) inp.focus();
    });
  });
  $('auth').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.box')) return;
    const t2 = firstEmpty(); if (t2) t2.focus();
  });

  const setGo = (cls: string): void => { const g = $('authGo'); g.classList.remove('load', 'ok'); if (cls) g.classList.add(cls); };
  $('authForm').onsubmit = async (e) => {
    e.preventDefault();
    const u = ($('authUser') as HTMLInputElement).value, p = ($('authPass') as HTMLInputElement).value, box = document.querySelector<HTMLElement>('#auth .box')!;
    box.classList.remove('err');
    ($('authGo') as HTMLButtonElement).disabled = true; setGo('load');
    msg(mode === 'login' ? t('auth.loggingIn') : t('auth.signingUp'), true);
    let text = '';
    try {
      const fn = mode === 'login' ? sb.auth.signInWithPassword : sb.auth.signUp;
      const { data, error } = await fn.call(sb.auth, { email: toEmail(u), password: p });
      if (error) throw error;
      if (!data.session) throw new Error(t('auth.errVerify'));
      setGo('ok'); msg('', true);
      await new Promise((r) => setTimeout(r, 560));
      await boot(data.session, true);
    } catch (err) {
      text = errText(err as { message?: string }); setGo(''); msg(text);
      void box.offsetWidth; box.classList.add('err');
      document.querySelectorAll('#auth .fld').forEach((f) => f.classList.remove('bad'));
      const bad = /رمز|password/i.test(text) ? $('authPass') : $('authUser');
      bad.closest('.fld')!.classList.add('bad');
      try { (bad as HTMLInputElement).focus(); } catch { /* ignore */ }
    } finally {
      ($('authGo') as HTMLButtonElement).disabled = false;
      setTimeout(() => setGo(''), 900);
    }
  };

  // already logged in?
  const open = (m: string): void => {
    const b = document.querySelector<HTMLElement>(`[data-auth="${m}"]`); if (b) b.click();
    $('landing').classList.add('gone'); $('auth').classList.remove('pre');
    setTimeout(() => ($('authUser') as HTMLInputElement).focus(), 500);
  };
  document.querySelectorAll<HTMLElement>('#landing [data-open]').forEach((b) => b.onclick = () => open(b.dataset.open!));
  sb.auth.getSession().then(({ data }) => {
    if (data.session) void boot(data.session, false); else $('landing').classList.remove('pre');
  }).catch(() => $('landing').classList.remove('pre'));

  // initial auth form labels
  setAuthMode('login');
}
