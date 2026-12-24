import {
  S, $, save, now, dur, dayKey, fmt, remaining, inProgress, onActive,
  moveInd, hooks, getCloud, setLastSyncAt, getLastSyncAt, markStatsDirty, persistLocal, defaults,
} from './state';
import type { Cloud, Mode, State } from './types';
import { t, num, setLang, getLang, applyI18n, clockTime } from './i18n';
import { revealTheme } from './theme';
import { alarm, unlockAudio, requestNotifyPermission } from './sound';
import { renderTasks, updateFolderPick, isTasksBusy, addTask, clearDone, setNewTaskFolder, getNewTaskFolder, openFolderMenuFor } from './tasks';
import { renderStats, setStatRange, setStatTab } from './stats';
import * as timer from './timer';
import * as focus from './focus';
import { mergeHistory, mergeSessions, mergeFolders, applyRemote } from './sync';

let setTab = 'time';
const labels = (): Record<Mode, string> => ({ work: t('mode.work'), short: t('mode.short'), long: t('mode.long') });
const C = 2 * Math.PI * 110;

const firstName = (): string => (S.profile.name || '').trim();
const setHi = (): void => { $('statHi').textContent = firstName() ? ' · ' + firstName() : ''; };

// ---------- transient toast (replaces native alert) ----------
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(msg: string): void {
  let el = $('appToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appToast';
    el.className = 'app-toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

// ---------- theme ----------
const mq = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme(): void {
  const th = S.settings.theme;
  const dark = th === 'dark' || (th === 'system' && mq.matches);
  document.body.classList.toggle('dark', dark);
}
mq.addEventListener && mq.addEventListener('change', applyTheme);

// ---------- rendering ----------
function renderTime(): void {
  const active = onActive();
  const r = active ? remaining() : dur(S.view);
  $('time').textContent = fmt(r);
  $('bar').style.strokeDashoffset = String(C * (1 - r / dur(S.view)));
  // tab title: show only break countdown, never the focus time
  document.title = (S.timer.running && S.timer.mode !== 'work')
    ? `${fmt(remaining())} · ${labels()[S.timer.mode]}`
    : t('app.name');
  if (!active && inProgress()) {
    $('resume').innerHTML = `${S.timer.running ? '▶' : '❚❚'} ${labels()[S.timer.mode]} <b>${fmt(remaining())}</b> — ${t('btn.back')}`;
  }
}

function render(): void {
  const b = document.body, active = onActive();
  b.classList.remove('m-work', 'm-short', 'm-long', 'a-work', 'a-short', 'a-long');
  b.classList.add('m-' + S.view, 'a-' + S.timer.mode);
  b.classList.toggle('tinted', S.timer.running && S.settings.bgChange);
  applyTheme();

  document.querySelectorAll<HTMLElement>('#modes button').forEach((btn) => {
    btn.classList.toggle('on', btn.dataset.m === S.view);
    const live = btn.dataset.m === S.timer.mode && S.timer.running;
    let dot = btn.querySelector('.live');
    if (live && !dot) { dot = document.createElement('span'); dot.className = 'live'; btn.appendChild(dot); }
    if (!live && dot) dot.remove();
  });

  const partial = active && S.timer.remaining < dur(S.timer.mode);
  $('toggle').textContent = active && S.timer.running ? t('btn.pause') : (partial ? t('btn.resume') : t('btn.start'));
  $('label').textContent = active
    ? (S.timer.running ? labels()[S.view] : (partial ? t('state.paused') : t('state.ready')))
    : labels()[S.view];
  ($('reset') as HTMLButtonElement).disabled = !active || !inProgress();
  ($('skip') as HTMLButtonElement).disabled = !active;
  $('resume').classList.toggle('show', !active && inProgress());

  const dots = $('dots'); dots.innerHTML = '';
  const done = S.timer.cycle % S.settings.interval || (S.timer.cycle && S.timer.mode === 'long' ? S.settings.interval : 0);
  for (let i = 0; i < S.settings.interval; i++) {
    const s = document.createElement('span'); if (i < done) s.className = 'f'; dots.appendChild(s);
  }
  const task = S.tasks.find((x) => x.id === S.activeTask);
  $('current').textContent = task ? t('current.doing', { task: task.text }) : '';
  focus.updateFab();
  renderTime(); renderTasks(); renderStats(); renderSettings();
}

function renderSettings(): void {
  document.querySelectorAll<HTMLInputElement>('[data-s]').forEach((i) => { if (document.activeElement !== i) i.value = String(S.settings[i.dataset.s as keyof typeof S.settings]); });
  document.querySelectorAll<HTMLElement>('[data-sw]').forEach((b) => b.classList.toggle('on', !!S.settings[b.dataset.sw as keyof typeof S.settings]));
  document.querySelectorAll('#themeSeg button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.th === S.settings.theme));
  document.querySelectorAll('#langSeg button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.lg === S.settings.lang));
  document.querySelectorAll('#statMode button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.sm === (S.settings.statsMode || 'simple')));
  document.querySelectorAll('#chimeChips button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.c === (S.settings.chime || 'classic')));
  const vol = $('volume') as HTMLInputElement;
  vol.value = String(S.settings.volume);
  vol.style.setProperty('--p', String(S.settings.volume));
  $('volVal').textContent = S.settings.volume ? num(S.settings.volume) + '٪' : t('set.muted');
  document.querySelectorAll<HTMLElement>('.num').forEach((w) => {
    const inp = w.querySelector('input') as HTMLInputElement, v = parseInt(inp.value);
    w.querySelectorAll<HTMLElement>('.st').forEach((b) => {
      b.setAttribute('aria-label', +b.dataset.step! > 0 ? t('set.test') : t('tasks.delete'));
      b.toggleAttribute('disabled', isNaN(v) ? false : (+b.dataset.step! > 0 ? v >= +inp.max : v <= +inp.min));
    });
  });
  moveInd($('themeSeg')); moveInd($('langSeg')); moveInd($('statMode')); moveInd($('setTab')); moveInd($('statTab'));
  const hint = $('syncHint');
  if (hint) {
    const cl = getCloud();
    const off = cl && cl.clock ? (cl.clock().off || 0) : 0;
    const secs = Math.round(Math.abs(off) / 100) / 10;
    const at = getLastSyncAt() ? clockTime(getLastSyncAt()) : '—';
    hint.textContent = t('set.clockInfo', { n: num(secs), dir: off >= 0 ? t('set.clockAhead') : t('set.clockBehind'), at });
  }
}

// ---------- language switch ----------
export function switchLang(lang: 'fa' | 'en'): void {
  S.settings.lang = lang;
  setLang(lang);
  save();
  render();
}

// ---------- modals ----------
function openModal(n: string): void {
  $('m-' + n).classList.add('open');
  if (n === 'stats') {
    S.settings.statsMode = 'simple';
    document.querySelectorAll('#statMode button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.sm === 'simple'));
    moveInd($('statMode')); markStatsDirty(); renderStats();
  }
  if (n === 'settings') { moveInd($('setTab')); moveInd($('themeSeg')); moveInd($('langSeg')); }
}
function closeModals(): void {
  document.querySelectorAll<HTMLElement>('.modal').forEach((m) => m.classList.remove('open'));
  $('ctip').classList.remove('show');
}

// ---------- name gate + welcome ----------
function hideGate(): void { $('nameGate').classList.remove('show'); }
function showGate(): void {
  $('nameGate').classList.add('show');
  ($('nameInput') as HTMLInputElement).value = firstName();
  setTimeout(() => { try { ($('nameInput') as HTMLInputElement).focus(); } catch { /* ignore */ } }, 420);
}
let wTimer: ReturnType<typeof setTimeout> | null = null;
const WDUR = 4600;
function welcome(name: string): void {
  const w = $('welcome');
  const nm = (name || '').trim();
  $('wName').textContent = nm ? t('welcome.title', { name: nm }) : t('welcome.titleAnon');
  $('wAva').textContent = nm ? nm.charAt(0) : '🍅';
  const today = ((S.history || {})[dayKey()] || {}).pomos || 0;
  const h = new Date().getHours();
  const sal = h < 12 ? t('welcome.greet.morning') : h < 18 ? t('welcome.greet.noon') : t('welcome.greet.evening');
  $('wMsg').textContent = S.timer.running ? t('welcome.running')
    : today ? t('welcome.today', { greet: sal, n: num(today) })
      : t('welcome.ready', { greet: sal });
  const ring = w.querySelector('.rfg') as HTMLElement | null;
  if (ring) { ring.style.animation = 'none'; void ring.getBoundingClientRect(); ring.style.animation = ''; }
  w.classList.remove('out'); w.classList.add('show');
  if (wTimer) clearTimeout(wTimer);
  wTimer = setTimeout(dismissWelcome, WDUR);
}
function dismissWelcome(): void {
  const w = $('welcome'); if (wTimer) clearTimeout(wTimer);
  w.classList.add('out'); setTimeout(() => w.classList.remove('show', 'out'), 380);
}

// ---------- ambient sound drawer ----------
const nAudios: Record<string, HTMLAudioElement> = {};
let nPlaying: string | null = null;
const setNVol = (v: number): void => {
  localStorage.setItem('pomo-noise-vol', String(v));
  if ($('noiseVolVal')) $('noiseVolVal').textContent = num(v) + '٪';
  for (const k in nAudios) nAudios[k].volume = (v / 100) * 0.9;
};
function stopSnd(): void {
  if (nPlaying) { nAudios[nPlaying].pause(); document.querySelector(`.nsound[data-snd="${nPlaying}"]`)?.classList.remove('playing'); nPlaying = null; }
}
function playSnd(key: string, src: string): void {
  if (nPlaying === key) { stopSnd(); return; }
  stopSnd();
  let a = nAudios[key];
  if (!a) { a = new Audio(src); a.loop = true; a.preload = 'auto'; nAudios[key] = a; a.addEventListener('error', () => { if (nPlaying === key) stopSnd(); }); }
  a.volume = (parseInt(localStorage.getItem('pomo-noise-vol') ?? '70', 10) / 100) * 0.9;
  a.play().then(() => { nPlaying = key; document.querySelector(`.nsound[data-snd="${key}"]`)?.classList.add('playing'); }).catch(() => { /* ignore */ });
}

// ---------- export / import ----------
function doExport(): void {
  const payload = {
    app: 'minimal-pomodoro', version: 4, exportedAt: new Date().toISOString(), lang: getLang(),
    data: { history: S.history, sessions: S.sessions, tasks: S.tasks, folders: S.folders, settings: S.settings },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `pomodoro-${dayKey()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function doImport(file: File): Promise<void> {
  try {
    const p = JSON.parse(await file.text());
    const d = p && p.app === 'minimal-pomodoro' ? p.data : null;
    if (!d || typeof d.history !== 'object') throw new Error();
    S.history = mergeHistory(S.history, d.history);
    S.sessions = mergeSessions(S.sessions, d.sessions);
    const ids = new Set(S.tasks.map((x) => x.id));
    (d.tasks || []).forEach((x: State['tasks'][number]) => { if (x && x.id && x.text && !ids.has(x.id)) S.tasks.push(x); });
    S.folders = mergeFolders(S.folders, d.folders);
    if (d.settings) {
      const keepLang = S.settings.lang;
      S.settings = { ...S.settings, ...d.settings, lang: keepLang };
    }
    markStatsDirty();
    save(); render();
    toast(t('set.importOk'));
  } catch {
    toast(t('set.importBad'));
  }
}

// ---------- boot ----------
export function startApp(cloud: Cloud): void {
  // apply the user's saved language (also fixes <html dir>) before the first render
  setLang(S.settings.lang || 'fa');
  const initialThemePending = !!(cloud.data && cloud.data.settings && cloud.data.settings.theme && cloud.data.settings.theme !== 'system');

  // ---------- assign cross-module hooks ----------
  hooks.render = render;
  hooks.renderTime = renderTime;
  hooks.renderTasks = renderTasks;
  hooks.renderStats = renderStats;
  hooks.renderSettings = renderSettings;
  hooks.closeModals = closeModals;
  hooks.isBusy = () => isTasksBusy();
  hooks.start = () => { if (S.timer.remaining <= 0) S.timer.remaining = dur(S.timer.mode); timer.start(); focus.syncFocusToTimer(); };
  hooks.onSessionEnd = (session) => { focus.syncFocusToTimer(); focus.onSessionEnd(session); };

  // ---------- ring bar ----------
  $('bar').style.strokeDasharray = String(C);

  // ---------- timer wiring ----------
  const start = () => { unlockAudio(); timer.start(); focus.syncFocusToTimer(); };
  const pause = () => { timer.pause(); focus.syncFocusToTimer(); };
  timer.hydrateTimer();
  timer.startTick();
  requestNotifyPermission();

  // ---------- live merge with the user's other devices ----------
  cloud.onRemote?.((r) => {
    const changed = applyRemote(r);
    if (!changed) return;
    focus.syncFocusToTimer();
    if (!isTasksBusy()) render(); else renderTime();
  });

  // ---------- Events ----------
  $('toggle').onclick = () => {
    if (onActive()) return S.timer.running ? pause() : start();
    // starting a different mode replaces the previous session
    timer.resetTimer(S.view); start();
  };
  $('reset').onclick = () => { timer.pause(); timer.resetTimer(S.timer.mode); focus.syncFocusToTimer(); save(); render(); };
  $('skip').onclick = () => { const n = timer.nextMode(S.timer.mode); timer.resetTimer(n); S.view = n; focus.syncFocusToTimer(); save(); render(); };
  $('resume').onclick = () => { S.view = S.timer.mode; save(); render(); };
  document.querySelectorAll<HTMLElement>('#modes button').forEach((b) => b.onclick = () => {
    S.view = b.dataset.m as Mode;
    if (!inProgress()) timer.resetTimer(S.view);
    save(); render();
  });

  $('addForm').onsubmit = (e) => { e.preventDefault(); addTask(($('taskInput') as HTMLInputElement).value); ($('taskInput') as HTMLInputElement).value = ''; };
  $('folderPick').onclick = (e) => {
    e.preventDefault();
    openFolderMenuFor(e.currentTarget as HTMLElement, getNewTaskFolder(), (id) => { setNewTaskFolder(id || null); save(); updateFolderPick(); });
  };
  $('clearDone').onclick = clearDone;

  document.querySelectorAll<HTMLElement>('[data-open]').forEach((b) => b.onclick = () => openModal(b.dataset.open!));
  document.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => b.onclick = closeModals);
  document.querySelectorAll<HTMLElement>('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModals(); }));

  const bindTabs = (segId: string, set: (v: string) => void) => document.querySelectorAll<HTMLElement>(`#${segId} button`).forEach((b) => b.onclick = () => {
    set(b.dataset.t!);
    document.querySelectorAll<HTMLElement>(`#${segId} button`).forEach((x) => x.classList.toggle('on', x === b));
    moveInd($(segId));
  });
  bindTabs('statTab', (v) => { setStatTab(v); markStatsDirty(); renderStats(); });
  bindTabs('setTab', (v) => {
    setTab = v;
    document.querySelectorAll<HTMLElement>('#m-settings [data-p]').forEach((p) => { p.hidden = p.dataset.p !== v; });
    moveInd($('themeSeg')); moveInd($('langSeg'));
  });

  // ---------- display name ----------
  ($('nameEdit') as HTMLInputElement).onchange = () => {
    S.profile.name = ($('nameEdit') as HTMLInputElement).value.trim().slice(0, 24);
    S.profile.asked = true;
    setHi();
    save();
  };

  // ---------- name gate ----------
  $('nameGo').onclick = () => {
    const v = ($('nameInput') as HTMLInputElement).value.trim().slice(0, 24);
    if (!v) { ($('nameInput') as HTMLInputElement).focus(); return; }
    S.profile.name = v; S.profile.asked = true;
    save(); hideGate(); setHi(); ($('nameEdit') as HTMLInputElement).value = v; render(); welcome(v);
  };
  ($('nameInput') as HTMLInputElement).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('nameGo').click(); } };
  $('nameSkip').onclick = () => { S.profile.asked = true; save(); hideGate(); welcome(firstName()); };
  $('wClose').onclick = dismissWelcome;

  // ---------- settings ----------
  document.querySelectorAll<HTMLInputElement>('[data-s]').forEach((i) => i.onchange = () => {
    const k = i.dataset.s as keyof typeof S.settings;
    const v = Math.max(+i.min, Math.min(+i.max, parseInt(i.value) || (S.settings[k] as number)));
    (S.settings[k] as number) = v;
    if (k === S.timer.mode && !inProgress()) S.timer.remaining = dur(k as Mode);
    else if (k === S.timer.mode && !S.timer.running) S.timer.remaining = Math.min(S.timer.remaining, dur(k as Mode));
    save(); render();
  });
  document.querySelectorAll<HTMLElement>('.num .st').forEach((btn) => btn.onclick = () => {
    const wrap = btn.closest('.num') as HTMLElement, inp = wrap.querySelector('input') as HTMLInputElement;
    const min = +inp.min, max = +inp.max, cur = parseInt(inp.value);
    const base = isNaN(cur) ? (+btn.dataset.step! > 0 ? min - 1 : max + 1) : cur;
    const v = Math.max(min, Math.min(max, base + (+btn.dataset.step!)));
    if (v === cur) return;
    inp.value = String(v);
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    wrap.classList.remove('bump'); void wrap.offsetWidth; wrap.classList.add('bump');
  });
  document.querySelectorAll<HTMLElement>('[data-sw]').forEach((b) => b.onclick = () => {
    const k = b.dataset.sw as keyof typeof S.settings;
    (S.settings[k] as boolean) = !(S.settings[k] as boolean);
    save(); render();
    if (k === 'focusFullscreen') focus.syncFocusToTimer();
  });
  ($('volume') as HTMLInputElement).oninput = () => { S.settings.volume = +($('volume') as HTMLInputElement).value; save(); renderSettings(); };
  ($('volume') as HTMLInputElement).onchange = () => alarm(true);
  $('testSound').onclick = () => {
    const b = $('testSound');
    b.classList.remove('ping'); void b.offsetWidth; b.classList.add('ping');
    alarm(true);
  };
  document.querySelectorAll<HTMLElement>('#chimeChips button').forEach((b) => b.onclick = () => {
    S.settings.chime = b.dataset.c as typeof S.settings.chime; save(); renderSettings(); alarm(true);
  });
  document.querySelectorAll<HTMLElement>('#themeSeg button').forEach((b) => b.onclick = (e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    revealTheme(() => {
      S.settings.theme = b.dataset.th as typeof S.settings.theme;
      try { localStorage.setItem('pomo-theme-pref', document.body.classList.contains('dark') ? 'dark' : 'light'); } catch { /* ignore */ }
      save(); render();
    }, r.left + r.width / 2, r.top + r.height / 2);
  });
  document.querySelectorAll<HTMLElement>('#langSeg button').forEach((b) => b.onclick = () => switchLang(b.dataset.lg as 'fa' | 'en'));

  // ---------- stats range / mode ----------
  document.querySelectorAll<HTMLElement>('#statRange button').forEach((b) => b.onclick = () => {
    setStatRange(+b.dataset.r!);
    document.querySelectorAll<HTMLElement>('#statRange button').forEach((x) => x.classList.toggle('on', x === b));
    markStatsDirty(); renderStats();
  });
  const setStatsMode = (m: 'simple' | 'adv') => {
    S.settings.statsMode = m;
    document.querySelectorAll<HTMLElement>('#statMode button').forEach((b) => b.classList.toggle('on', b.dataset.sm === m));
    markStatsDirty(); renderStats(); save();
  };
  document.querySelectorAll<HTMLElement>('#statMode button').forEach((b) => b.onclick = () => setStatsMode(b.dataset.sm as 'simple' | 'adv'));

  // ---------- chart tooltips ----------
  const ctip = $('ctip');
  const showTip = (e: Event) => {
    const col = (e.target as HTMLElement).closest('.col') as HTMLElement | null;
    if (!col || !col.dataset.tip) return;
    ctip.textContent = col.dataset.tip;
    ctip.classList.add('show');
    const r = col.getBoundingClientRect(), w = ctip.offsetWidth, h = ctip.offsetHeight;
    ctip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    ctip.style.top = Math.max(8, r.top - h - 8) + 'px';
  };
  const hideTip = () => ctip.classList.remove('show');
  ['chart', 'chart7'].forEach((id) => { const el = $(id); el.addEventListener('pointerover', showTip); el.addEventListener('pointerleave', hideTip); });
  window.addEventListener('resize', () => { moveInd($('themeSeg')); moveInd($('langSeg')); moveInd($('statMode')); moveInd($('statRange')); });

  // ---------- quick toggles ----------
  $('themeQuick').onclick = (e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const next = document.body.classList.contains('dark') ? 'light' : 'dark';
    revealTheme(() => {
      S.settings.theme = next as typeof S.settings.theme;
      try { localStorage.setItem('pomo-theme-pref', next); } catch { /* ignore */ }
      save(); render();
    }, r.left + r.width / 2, r.top + r.height / 2);
  };
  $('langQuick').onclick = () => switchLang(getLang() === 'fa' ? 'en' : 'fa');

  // ---------- two-step destructive confirm (no browser dialog) ----------
  let armTimer: ReturnType<typeof setTimeout> | null = null;
  $('resetAll').onclick = () => {
    const b = $('resetAll');
    if (b.dataset.label === undefined) b.dataset.label = b.innerHTML;
    if (!armTimer) {
      b.classList.add('armed');
      b.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>${t('set.resetConfirm')}`;
      armTimer = setTimeout(() => { armTimer = null; b.classList.remove('armed'); b.innerHTML = b.dataset.label!; }, 4000);
      return;
    }
    clearTimeout(armTimer); armTimer = null;
    b.classList.remove('armed'); b.innerHTML = b.dataset.label!;
    const lang = S.settings.lang;
    const nd = defaults();
    nd.settings.lang = lang;
    Object.assign(S, nd); save(); closeModals(); render();
  };

  // ---------- drawer ----------
  $('handle').onclick = () => { S.drawer = !S.drawer; save(); renderTasks(); };

  // ---------- ambient drawer ----------
  if ($('nhandle')) {
    const nVol0 = Math.max(0, Math.min(100, parseInt(localStorage.getItem('pomo-noise-vol') ?? '70', 10)));
    $('nhandle').onclick = () => $('ndrawer').classList.toggle('open');
    $('noiseClose').onclick = () => $('ndrawer').classList.remove('open'); // sound keeps playing — it's ambient
    const nv = $('noiseVol') as HTMLInputElement;
    if (nv) { nv.value = String(nVol0); setNVol(nVol0); nv.oninput = () => setNVol(+(nv.value)); }
    document.querySelectorAll<HTMLElement>('.nsound').forEach((b) => b.onclick = () => playSnd(b.dataset.snd!, b.dataset.src!));
  }

  // ---------- export / import ----------
  $('exportBtn').onclick = doExport;
  $('importBtn').onclick = () => ($('importFile') as HTMLInputElement).click();
  ($('importFile') as HTMLInputElement).onchange = (e) => {
    const file = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = '';
    if (file) doImport(file);
  };

  // ---------- logout (two-step, no native confirm) ----------
  let outArm: ReturnType<typeof setTimeout> | null = null;
  const outBtn = $('logoutBtn');
  const doLogout = async () => {
    persistLocal();
    try { await cloud.resync?.(); } catch { /* ignore */ }
    try { localStorage.removeItem('minimal-pomodoro-v1:' + cloud.uid); } catch { /* ignore */ }
    location.reload();
  };
  outBtn.onclick = () => {
    if (!outArm) {
      outBtn.classList.add('armed'); outBtn.setAttribute('title', t('confirm.logout'));
      outArm = setTimeout(() => { outArm = null; outBtn.classList.remove('armed'); }, 3500);
      return;
    }
    clearTimeout(outArm); outArm = null;
    void doLogout();
  };

  // ---------- global keys ----------
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if ($('m-distraction')?.classList.contains('open')) { focus.closeDistraction(); return; }
      if ($('ndrawer') && $('ndrawer').classList.contains('open')) { $('ndrawer').classList.remove('open'); return; }
      if (S.drawer && !document.querySelector('.modal.open')) { S.drawer = false; save(); renderTasks(); }
      return closeModals();
    }
    if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement?.tagName || '')) { e.preventDefault(); $('toggle').click(); }
  });
  window.addEventListener('beforeunload', () => { S.savedAt = now(); persistLocal(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

  // ---------- manual "sync now" ----------
  $('syncNow').onclick = async () => {
    const btn = $('syncNow'), hint = $('syncHint');
    if (!cloud.resync) { hint.textContent = t('set.syncUnavailable'); return; }
    btn.classList.add('spin'); hint.textContent = t('set.syncing');
    try { await cloud.resync(); setLastSyncAt(now()); } catch { hint.textContent = t('set.syncFail'); }
    setTimeout(() => btn.classList.remove('spin'), 750);
    render();
  };

  // ---------- focus + i18n wiring ----------
  focus.initFocus();
  hooks.onLangChange = () => { applyI18n(document); render(); };

  // ---------- final boot ----------
  setLastSyncAt(now());
  try { localStorage.removeItem('pomo-score-cache'); } catch { /* ignore */ }
  setHi();
  ($('nameEdit') as HTMLInputElement).value = firstName();
  document.querySelectorAll<HTMLElement>('#m-settings [data-p]').forEach((p) => { p.hidden = p.dataset.p !== setTab; });
  render();
  if (initialThemePending) save();   // persist the landing-picked theme into the user's cloud data
  if (!S.profile.asked) showGate(); else if (cloud.fresh) welcome(firstName());
}
