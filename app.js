// The app is started by the auth script below once the user has logged in.
// cloud = { uid, data, save(state) }

// ---------- Theme reveal: cross-fade from the exact point the toggle was pressed ----------
// Uses the View Transitions API where available; otherwise falls back to the CSS color transition.
window.revealTheme = (apply, x, y) => {
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof document.startViewTransition !== 'function' || reduce) { apply(); return; }
  if (x == null) { const b = document.activeElement && document.activeElement.getBoundingClientRect ? document.activeElement.getBoundingClientRect() : null; x = b ? b.left + b.width / 2 : innerWidth / 2; y = b ? b.top + b.height / 2 : innerHeight / 2; }
  let ran = false;
  const guarded = () => { if (!ran) { ran = true; apply(); } };
  // Suppress all CSS transitions for the duration of the view transition so the new
  // snapshot is the final palette immediately (kills the laggy half-fade).
  const root = document.documentElement;
  root.classList.add('no-tx');
  const vt = document.startViewTransition(guarded);
  vt.ready.then(() => {
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r + 4}px at ${x}px ${y}px)`] },
      { duration: 430, easing: 'cubic-bezier(.32,.72,.24,1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => {});
  // restore transitions once the reveal is done (or if it never started)
  const cleanup = () => root.classList.remove('no-tx');
  if (vt.finished && vt.finished.then) vt.finished.then(cleanup).catch(cleanup);
  setTimeout(cleanup, 700);
  // safety: if the transition lifecycle stalls, still apply the change
  setTimeout(guarded, 80);
};

window.startPomodoro = (cloud) => {
  // ---------- Time ----------
  // All timer math goes through now(): the server-corrected clock, so a session started on the
  // phone shows the exact same remaining time on the laptop.
  const now = () => (typeof cloud.now === 'function' ? cloud.now() : Date.now());

  // ---------- Storage (per-user localStorage cache + cloud sync) ----------
  const KEY = 'minimal-pomodoro-v1:' + cloud.uid;
  const mem = {};
  const store = {
    get() {
      let local = null;
      try { local = JSON.parse(localStorage.getItem(KEY)); } catch { local = mem[KEY] || null; }
      const c = cloud.data;
      if (c && local) return (local.savedAt || 0) > (c.savedAt || 0) ? local : c;
      return c || local || null;
    },
    set(v) {
      v.savedAt = now();
      try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { mem[KEY] = v; }
      cloud.save(v);
    }
  };

  const defaults = {
    settings: { work: 25, short: 5, long: 15, interval: 4, autoStart: false, autoAmbient: false, volume: 80, chime: 'classic', bgChange: false, theme: 'system', dailyGoal: 8, statsMode: 'simple' },
    // the active (running or paused) session — endAt is a server-clock instant shared by all devices
    timer: { mode: 'work', running: false, endAt: null, remaining: 25 * 60, cycle: 0, sid: null },
    view: 'work',       // the mode tab currently being looked at
    drawer: false,      // tasks drawer open?
    tasks: [],
    folders: [],        // [{ id, name, collapsed }] — groups tasks in the drawer
    activeTask: null,
    history: {},        // { 'YYYY-MM-DD': { pomos, minutes } }
    sessions: [],       // [{ ts, min, task, text }] — one entry per finished focus block
    credited: null,     // sid of the session already counted (stops double counting across devices)
    tomb: [],           // deleted task ids, so a delete syncs instead of coming back
    profile: { name: '', asked: false }   // display name, used in the welcome + stats header
  };
  const saved = store.get() || {};
  const S = {
    ...defaults, ...saved,
    settings: { ...defaults.settings, ...(saved.settings || {}) },
    timer: { ...defaults.timer, ...(saved.timer || {}) },
    profile: { ...defaults.profile, ...(saved.profile || {}) },
    sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
    folders: Array.isArray(saved.folders) ? saved.folders : [],
    tomb: Array.isArray(saved.tomb) ? saved.tomb : []
  };
  // migrate from v1 "sound" toggle
  if (saved.settings && saved.settings.sound === false && saved.settings.volume === undefined) S.settings.volume = 0;
  delete S.settings.sound; delete S.tab;
  if (!saved.view) S.view = S.timer.mode;
  // a theme picked on the landing page carries into the app and is saved to the user's data
  try { const pre = localStorage.getItem('pomo-theme-pref'); if (pre) S.settings.theme = pre; } catch {}
  const initialThemePending = !!(S.settings.theme && S.settings.theme !== 'system');
  let statRange = 30, statsDirty = true, lastSyncAt = 0, statTab = 'over', setTab = 'time', simpleFx = false;
  const save = () => { statsDirty = true; store.set(S); };

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const fa = (v) => String(v).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (s) => fa(`${pad(Math.floor(s / 60))}:${pad(s % 60)}`);
  const dayKey = (d) => {
    const x = d == null ? new Date(now()) : (d instanceof Date ? d : new Date(d));
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  };
  const dur = (m) => S.settings[m] * 60;
  const labels = { work: 'تمرکز', short: 'استراحت کوتاه', long: 'استراحت بلند' };
  const C = 2 * Math.PI * 110;
  $('bar').style.strokeDasharray = C;

  const remaining = () => S.timer.running
    ? Math.max(0, Math.round((S.timer.endAt - now()) / 1000))
    : S.timer.remaining;
  // true if the active session has been started (running or paused mid-way)
  const inProgress = () => S.timer.running || S.timer.remaining < dur(S.timer.mode);
  const onActive = () => S.view === S.timer.mode;

  // ---------- Sound (loud, selectable chimes + iOS/iPadOS Safari safe playback) ----------
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function setPlaybackSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {}
  }

  let actx = null, keepAlive = null;
  function attachKeepAlive() {
    try {
      if (!actx || keepAlive || actx.state !== 'running') return;
      const buf = actx.createBuffer(1, Math.min(actx.sampleRate, 4096), actx.sampleRate);
      const src = actx.createBufferSource();
      const g = actx.createGain();
      g.gain.value = 0.0001;
      src.buffer = buf; src.loop = true;
      src.connect(g); g.connect(actx.destination);
      src.start(0);
      keepAlive = src;
    } catch {}
  }
  function audio() {
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state !== 'running') {
        const p = actx.resume();
        if (p && p.then) p.then(attachKeepAlive).catch(() => {});
      } else {
        attachKeepAlive();
      }
    } catch {}
    return actx;
  }

  // ---------- Pure-JS 16-bit mono PCM WAV encoder (bypasses iOS Web Audio mute switch & suspension) ----------
  const WAV_SR = 22050;
  function encodeWavBytes(samples, sr) {
    const n = samples.length;
    const buf = new ArrayBuffer(44 + n * 2);
    const dv = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    dv.setUint32(4, 36 + n * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);          // PCM
    dv.setUint16(22, 1, true);          // mono
    dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * 2, true);     // byte rate
    dv.setUint16(32, 2, true);          // block align
    dv.setUint16(34, 16, true);         // bits per sample
    writeStr(36, 'data');
    dv.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    return new Uint8Array(buf);
  }
  function makeWavBlobUrl(samples, sr) {
    const bytes = encodeWavBytes(samples, sr);
    return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  }
  // Tiny ~50ms silent WAV data URI used only to unlock alarmEl inside a user gesture
  const SILENT_WAV = (() => {
    try {
      const bytes = encodeWavBytes(new Float32Array(400), 8000);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return 'data:audio/wav;base64,' + btoa(bin);
    } catch { return ''; }
  })();
  // 4-second inaudible keep-alive WAV with ±1 LSB dither (~-90 dBFS) so iOS CoreAudio/AVFoundation
  // keeps the page alive and audio session active while the user switches apps
  const KEEPALIVE_WAV_URL = (() => {
    try {
      const samples = new Float32Array(32000); // 4s at 8000 Hz
      for (let i = 0; i < samples.length; i++) {
        samples[i] = ((i & 255) === 0) ? ((i & 256) ? 1.1 / 32767 : -1 / 32768) : 0;
      }
      return makeWavBlobUrl(samples, 8000);
    } catch { return ''; }
  })();

  function oscSample(type, phase) {
    const p = phase - Math.floor(phase);
    if (type === 'square') return p < 0.5 ? 1 : -1;
    if (type === 'triangle') return p < 0.25 ? 4 * p : (p < 0.75 ? 2 - 4 * p : 4 * p - 4);
    if (type === 'sawtooth') return 2 * p - 1;
    return Math.sin(2 * Math.PI * p);
  }
  function mixTone(out, sr, type, freq, tStart, dur, peak, atk = 0.012) {
    const i0 = Math.max(0, Math.floor(tStart * sr));
    const i1 = Math.min(out.length, Math.ceil((tStart + dur + 0.02) * sr));
    const endT = tStart + dur;
    const vMin = 0.0001;
    const upRatio = peak / vMin;
    const dnRatio = vMin / peak;
    for (let i = i0; i < i1; i++) {
      const dt = i / sr - tStart;
      if (dt < 0) continue;
      let env;
      if (dt < atk) {
        env = vMin * Math.pow(upRatio, dt / atk);
      } else if (dt <= dur) {
        env = peak * Math.pow(dnRatio, (dt - atk) / Math.max(0.001, dur - atk));
      } else {
        break;
      }
      if (i / sr > endT) break;
      out[i] += oscSample(type, freq * dt) * env;
    }
  }
  function mixSiren(out, sr, tStart) {
    const dur = 0.86;
    const i0 = Math.max(0, Math.floor(tStart * sr));
    const i1 = Math.min(out.length, Math.ceil((tStart + 0.9) * sr));
    const vMin = 0.0001, peak = 0.55;
    let phase = 0;
    for (let i = i0; i < i1; i++) {
      const dt = i / sr - tStart;
      if (dt < 0 || dt > dur) continue;
      const freq = dt < 0.4
        ? 620 + (1180 - 620) * (dt / 0.4)
        : 1180 + (620 - 1180) * Math.min(1, (dt - 0.4) / 0.4);
      let env;
      if (dt < 0.05) env = vMin * Math.pow(peak / vMin, dt / 0.05);
      else if (dt < 0.7) env = peak;
      else env = peak * Math.pow(vMin / peak, (dt - 0.7) / (dur - 0.7));
      phase += freq / sr;
      out[i] += oscSample('sawtooth', phase) * env;
    }
  }

  // each chime schedules ONE burst; alarm() repeats it. All are tuned loud.
  const CHIMES = {
    classic: { name: 'کلاسیک', gap: 1.1, tail: 0.55, burst(ctx, out, t) {
      [880, 880, 1320].forEach((f, i) => tone(ctx, out, 'square', f, t + i * 0.18, 0.16, 0.5));
    }, synth(out, sr, t) {
      [880, 880, 1320].forEach((f, i) => mixTone(out, sr, 'square', f, t + i * 0.18, 0.16, 0.5));
    } },
    bell: { name: 'زنگ', gap: 1.3, tail: 1.62, burst(ctx, out, t) {
      // inharmonic partials -> real bell ring, long decay
      [[660, 1], [1760, 0.5], [2640, 0.28]].forEach(([f, a]) => tone(ctx, out, 'sine', f, t, 1.1, 0.6 * a));
      [[880, 1], [2340, 0.5]].forEach(([f, a]) => tone(ctx, out, 'sine', f, t + 0.5, 1.1, 0.55 * a));
    }, synth(out, sr, t) {
      [[660, 1], [1760, 0.5], [2640, 0.28]].forEach(([f, a]) => mixTone(out, sr, 'sine', f, t, 1.1, 0.6 * a));
      [[880, 1], [2340, 0.5]].forEach(([f, a]) => mixTone(out, sr, 'sine', f, t + 0.5, 1.1, 0.55 * a));
    } },
    digital: { name: 'دیجیتال', gap: 0.9, tail: 0.45, burst(ctx, out, t) {
      [1046, 1568, 2093, 1568].forEach((f, i) => tone(ctx, out, 'square', f, t + i * 0.11, 0.1, 0.5));
    }, synth(out, sr, t) {
      [1046, 1568, 2093, 1568].forEach((f, i) => mixTone(out, sr, 'square', f, t + i * 0.11, 0.1, 0.5));
    } },
    marimba: { name: 'ماریمبا', gap: 1.15, tail: 0.92, burst(ctx, out, t) {
      [523, 659, 784, 1046].forEach((f, i) => tone(ctx, out, 'triangle', f, t + i * 0.13, 0.5, 0.75, 0.02));
    }, synth(out, sr, t) {
      [523, 659, 784, 1046].forEach((f, i) => mixTone(out, sr, 'triangle', f, t + i * 0.13, 0.5, 0.75, 0.02));
    } },
    siren: { name: 'آژیر', gap: 1.5, tail: 0.92, burst(ctx, out, t) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(620, t);
      o.frequency.linearRampToValueAtTime(1180, t + 0.4); o.frequency.linearRampToValueAtTime(620, t + 0.8);
      o.connect(g); g.connect(out);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55, t + 0.05);
      g.gain.setValueAtTime(0.55, t + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.86);
      o.start(t); o.stop(t + 0.9);
    }, synth(out, sr, t) {
      mixSiren(out, sr, t);
    } },
    crystal: { name: 'کریستال', gap: 1.25, tail: 1.0, burst(ctx, out, t) {
      // bright glassy ascending arpeggio + upper shimmer
      [1046, 1318, 1568, 2093].forEach((f, i) => tone(ctx, out, 'sine', f, t + i * 0.12, 0.62, 0.6, 0.008));
      [2093, 2637].forEach((f, i) => tone(ctx, out, 'sine', f, t + 0.06 + i * 0.12, 0.5, 0.24, 0.008));
    }, synth(out, sr, t) {
      [1046, 1318, 1568, 2093].forEach((f, i) => mixTone(out, sr, 'sine', f, t + i * 0.12, 0.62, 0.6, 0.008));
      [2093, 2637].forEach((f, i) => mixTone(out, sr, 'sine', f, t + 0.06 + i * 0.12, 0.5, 0.24, 0.008));
    } }
  };

  const chimeWavCache = new Map();
  function buildChimeWav(chimeKey, volPercent, reps) {
    const ch = CHIMES[chimeKey] || CHIMES.classic;
    const vol = Math.max(0, Math.min(1, volPercent / 100));
    const t0 = 0.03;
    let totalDur, samples;
    if (reps === 'ring') {
      // Single continuous multi-round alarm WAV (2 rounds × 2 bursts) with no gap where iOS can drop audio
      totalDur = 4.03 + ch.gap + ch.tail + 0.1;
      samples = new Float32Array(Math.ceil(totalDur * WAV_SR));
      ch.synth(samples, WAV_SR, t0);
      ch.synth(samples, WAV_SR, t0 + ch.gap);
      ch.synth(samples, WAV_SR, 4.03);
      ch.synth(samples, WAV_SR, 4.03 + ch.gap);
    } else {
      totalDur = t0 + (reps - 1) * ch.gap + ch.tail + 0.06;
      samples = new Float32Array(Math.ceil(totalDur * WAV_SR));
      for (let r = 0; r < reps; r++) ch.synth(samples, WAV_SR, t0 + r * ch.gap);
    }
    // Soft-limit scaled by volume so volume works even on iOS where el.volume is read-only
    const gain = vol * 1.7;
    for (let i = 0; i < samples.length; i++) samples[i] = Math.tanh(samples[i] * gain);
    return makeWavBlobUrl(samples, WAV_SR);
  }
  function getChimeWav(chimeKey, volPercent, reps) {
    const ck = CHIMES[chimeKey] ? chimeKey : 'classic';
    const vp = Math.max(0, Math.min(100, Math.round(volPercent)));
    const key = `${ck}|${vp}|${reps}`;
    if (chimeWavCache.has(key)) return chimeWavCache.get(key);
    const url = buildChimeWav(ck, vp, reps);
    chimeWavCache.set(key, url);
    if (chimeWavCache.size > 24) {
      const oldestKey = chimeWavCache.keys().next().value;
      const oldestUrl = chimeWavCache.get(oldestKey);
      chimeWavCache.delete(oldestKey);
      if (oldestUrl && oldestUrl !== alarmEl.src) {
        try { URL.revokeObjectURL(oldestUrl); } catch {}
      }
    }
    return url;
  }

  // Persistent unlocked <audio> element for iOS/iPadOS Safari keep-alive & alarm playback
  const alarmEl = new Audio();
  alarmEl.preload = 'auto';
  alarmEl.playsInline = true;
  alarmEl.setAttribute('playsinline', '');
  let alarmUnlocked = false, alarmUnlocking = false, alarmMode = 'idle', alarmLoadedKey = null;

  function updateTimerMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      if (typeof Ambient !== 'undefined' && Ambient && Ambient.anyPlaying && Ambient.anyPlaying()) return;
      if (alarmMode === 'keepalive' || alarmMode === 'ringing') {
        navigator.mediaSession.playbackState = 'playing';
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `${labels[S.timer.mode] || 'تمرکز'} — پومودورو`,
          artist: 'پومودورو',
          album: 'تایمر فعال'
        });
      } else {
        navigator.mediaSession.playbackState = 'paused';
      }
    } catch {}
  }

  function startKeepAlive() {
    if (!isIOS || !S.timer.running || alarmMode !== 'idle' || !KEEPALIVE_WAV_URL) return;
    setPlaybackSession();
    alarmMode = 'keepalive';
    try {
      alarmEl.loop = true;
      alarmEl.muted = false;
      if (alarmLoadedKey !== 'keepalive') {
        alarmEl.src = KEEPALIVE_WAV_URL;
        alarmLoadedKey = 'keepalive';
      }
      const p = alarmEl.play();
      if (p && p.then) {
        p.then(() => {
          alarmUnlocked = true;
          updateTimerMediaSession();
        }).catch(() => {
          if (alarmMode === 'keepalive') alarmMode = 'idle';
        });
      }
    } catch {
      if (alarmMode === 'keepalive') alarmMode = 'idle';
    }
  }
  function stopKeepAlive() {
    if (alarmMode !== 'keepalive') return;
    alarmMode = 'idle';
    try {
      alarmEl.pause();
      alarmEl.loop = false;
      alarmEl.currentTime = 0;
    } catch {}
    updateTimerMediaSession();
  }

  alarmEl.addEventListener('ended', () => {
    if (alarmMode === 'ringing') {
      alarmMode = 'idle';
      if (isIOS && S.timer.running) startKeepAlive();
      else updateTimerMediaSession();
    }
  });
  alarmEl.addEventListener('error', () => {
    if (alarmMode !== 'idle') alarmMode = 'idle';
  });
  alarmEl.addEventListener('pause', () => {
    if (alarmMode === 'keepalive' && alarmEl.paused && !alarmEl.ended) {
      alarmMode = 'idle';
      updateTimerMediaSession();
    }
  });

  function primeAlarmEl() {
    if (!(S.settings.volume > 0)) return;
    const ck = CHIMES[S.settings.chime] ? S.settings.chime : 'classic';
    const vp = Math.max(0, Math.min(100, Math.round(S.settings.volume)));
    const targetReps = isIOS ? 'ring' : 2;
    const key = `${ck}|${vp}|${targetReps}`;
    // Always pre-synthesize into chimeWavCache so it is ready instantaneously at completion
    let url;
    try { url = getChimeWav(ck, vp, targetReps); } catch { return; }
    if (!alarmUnlocked || alarmMode !== 'idle' || alarmLoadedKey === key) return;
    try {
      alarmEl.loop = false;
      alarmEl.src = url;
      alarmLoadedKey = key;
      alarmEl.load();
    } catch {}
  }

  // unlock audio inside a real user gesture (required on iOS; re-arms if interrupted)
  function unlockAudio() {
    setPlaybackSession();
    const ctx = audio();
    try {
      if (ctx && ctx.state === 'running') {
        const o = ctx.createOscillator(), g = ctx.createGain();
        g.gain.value = 0.0001; o.connect(g); g.connect(ctx.destination);
        o.start(0); o.stop(ctx.currentTime + 0.03);
      }
    } catch {}
    if (!alarmUnlocked && !alarmUnlocking && alarmMode === 'idle' && SILENT_WAV) {
      alarmUnlocking = true;
      try {
        alarmEl.loop = false;
        alarmEl.src = SILENT_WAV;
        alarmLoadedKey = 'silent';
        alarmEl.muted = true;
        const p = alarmEl.play();
        if (p && p.then) {
          p.then(() => {
            alarmUnlocking = false;
            alarmUnlocked = true;
            if (alarmMode !== 'idle') return;
            try { alarmEl.pause(); alarmEl.currentTime = 0; } catch {}
            alarmEl.muted = false;
            if (isIOS && S.timer.running) startKeepAlive();
            else primeAlarmEl();
          }).catch(() => {
            alarmUnlocking = false;
            alarmEl.muted = false;
          });
        } else {
          alarmUnlocking = false;
          alarmEl.muted = false;
        }
      } catch {
        alarmUnlocking = false;
        alarmEl.muted = false;
      }
    }
  }
  let ambientResumedOnce = false;
  function onUserGesture() {
    if (!alarmUnlocked || !actx || actx.state !== 'running') unlockAudio();
    if (isIOS && S.timer.running && alarmMode === 'idle') startKeepAlive();
    if (!ambientResumedOnce) {
      ambientResumedOnce = true;
      try { Ambient.resumeSaved(); } catch {}
    }
  }
  ['touchstart', 'touchend', 'click', 'keydown'].forEach((ev) =>
    document.addEventListener(ev, onUserGesture, { passive: true }));

  function tone(ctx, out, type, freq, t, dur, peak, atk = 0.012) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    o.connect(g); g.connect(out);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function playWebAudio(vol, reps, onFail) {
    const ctx = audio();
    if (!ctx) { if (onFail) onFail(); return false; }
    const ch = CHIMES[S.settings.chime] || CHIMES.classic;
    const schedule = () => {
      try {
        const master = ctx.createGain();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 6; comp.release.value = 0.18;
        master.gain.value = vol * 1.7;            // boosted, compressor keeps it clean but loud
        master.connect(comp); comp.connect(ctx.destination);
        const t0 = ctx.currentTime + 0.05;
        for (let r = 0; r < reps; r++) ch.burst(ctx, master, t0 + r * ch.gap);
      } catch { if (onFail) onFail(); }
    };
    if (ctx.state === 'running') {
      schedule();
      return true;
    }
    try {
      const p = ctx.resume();
      if (p && p.then) {
        p.then(() => {
          if (ctx.state === 'running') schedule();
          else if (onFail) onFail();
        }).catch(() => { if (onFail) onFail(); });
      } else if (onFail) {
        onFail();
      }
    } catch {
      if (onFail) onFail();
    }
    return false;
  }
  function playHtmlAudio(vol, reps, allowFallback = true) {
    try {
      const ck = CHIMES[S.settings.chime] ? S.settings.chime : 'classic';
      const vp = Math.max(0, Math.min(100, Math.round(S.settings.volume)));
      const key = `${ck}|${vp}|${reps}`;
      // Switch mode BEFORE changing src/loop so any pause event fired during swap is ignored
      alarmMode = 'ringing';
      alarmEl.loop = false;
      alarmEl.muted = false;
      if (alarmLoadedKey !== key) {
        alarmEl.src = getChimeWav(ck, vp, reps);
        alarmLoadedKey = key;
      }
      try { alarmEl.currentTime = 0; } catch {}
      const p = alarmEl.play();
      if (p && p.then) {
        p.then(() => {
          alarmUnlocked = true;
          updateTimerMediaSession();
        }).catch(() => {
          alarmMode = 'idle';
          if (allowFallback) playWebAudio(vol, typeof reps === 'number' ? reps : 2);
        });
      }
    } catch {
      alarmMode = 'idle';
      if (allowFallback) playWebAudio(vol, typeof reps === 'number' ? reps : 2);
    }
  }
  function alarm(force, fullRing = false) {
    const vol = S.settings.volume / 100;
    if (!vol) return;
    setPlaybackSession();
    if (isIOS) {
      playHtmlAudio(vol, force ? 1 : (fullRing ? 'ring' : 2), true);
    } else {
      const reps = force ? 1 : 2;
      playWebAudio(vol, reps, () => playHtmlAudio(vol, reps, false));
    }
  }
  function notify(title, body) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      new Notification(title, { body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'pomo', renotify: true, vibrate: [400, 200, 400] });
    } catch {}
  }
  // ---------- "time's up": loud repeating alarm + a real system notification (no blocking overlay) ----------
  let ringTimer = null, ringMax = null;
  function stopRing() {
    if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
    if (ringMax) { clearTimeout(ringMax); ringMax = null; }
    if (alarmMode === 'ringing') {
      alarmMode = 'idle';
      try { alarmEl.pause(); alarmEl.currentTime = 0; } catch {}
      if (isIOS && S.timer.running) startKeepAlive();
      else updateTimerMediaSession();
    }
  }
  function ring(finishedMode) {
    const title = finishedMode === 'work' ? 'پومودورو تمام شد ☕ وقت استراحت' : 'استراحت تمام شد 🎯 وقت تمرکز';
    const body = finishedMode === 'work' ? 'چند نفس عمیق بکش، بعد ادامه بده.' : 'برگشتی؛ حالا عمیق تمرکز کن.';
    stopRing();
    if (isIOS) {
      // One continuous multi-round WAV on the already-active alarmEl so background playback has no silent gap
      alarm(false, true);
      notify(title, body);
      try { if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } catch {}
      ringMax = setTimeout(stopRing, 9000);
    } else {
      alarm();
      notify(title, body);
      try { if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } catch {}
      // two short, spaced-out repeats instead of ~20s of continuous noise
      ringTimer = setInterval(() => {
        alarm();
        try { if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } catch {}
      }, 4000);
      ringMax = setTimeout(stopRing, 8000);
    }
  }

  // ---------- Theme ----------
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const t = S.settings.theme;
    const dark = t === 'dark' || (t === 'system' && mq.matches);
    document.body.classList.toggle('dark', dark);
  }
  mq.addEventListener && mq.addEventListener('change', applyTheme);

  // ---------- Ambient sound mixer (Web Audio) ----------
  // Registry drives the drawer UI so adding a sound is one line here.
  // New clips are verified CC0 / public-domain loops (see sounds/LICENSES.txt).
  const AMBIENT_SOUNDS = [
    { key: 'rain',    fa: 'باران',             src: 'sounds/rain.m4a' },
    { key: 'rain2',   fa: 'باران پشت پنجره',   src: 'sounds/rain2.m4a' },
    { key: 'ocean',   fa: 'اقیانوس',           src: 'sounds/ocean.m4a' },
    { key: 'thunder', fa: 'رعد و توفان',       src: 'sounds/thunder.m4a' },
    { key: 'wind',    fa: 'باد میان درختان',   src: 'sounds/wind.m4a' },
    { key: 'stream',  fa: 'جویبار',            src: 'sounds/stream.m4a' },
    { key: 'forest',  fa: 'جنگل آرام',         src: 'sounds/forest.m4a' },
    { key: 'fire',    fa: 'شومینه',            src: 'sounds/fire.m4a' },
    { key: 'fan',     fa: 'پنکه',              src: 'sounds/fan.m4a' },
    { key: 'white',   fa: 'نویز سفید',         src: 'sounds/white.m4a' },
    { key: 'pink',    fa: 'نویز صورتی',        src: 'sounds/pink.m4a' },
    { key: 'brown',   fa: 'نویز قهوه‌ای',      src: 'sounds/brown.m4a' },
  ];
  const AMBIENT_ICONS = {
    rain: '<path d="M7 15a4.5 4.5 0 1 1 .8-8.9A5.5 5.5 0 0 1 18.5 8 3.8 3.8 0 0 1 18 15"/><path d="M8 19l-1 2M12 19l-1 2M16 19l-1 2"/>',
    rain2: '<rect x="4" y="3" width="16" height="14" rx="2"/><path d="M12 3v14M4 10h16"/><path d="M7 20l-1 1.5M12 20l-1 1.5M17 20l-1 1.5"/>',
    ocean: '<path d="M2 8c2 0 2 2 4 2s2-2 4-2 2 2 4 2 2-2 4-2 2 2 4 2M2 14c2 0 2 2 4 2s2-2 4-2 2 2 4 2 2-2 4-2 2 2 4 2"/>',
    thunder: '<path d="M7 15a4.5 4.5 0 1 1 .8-8.9A5.5 5.5 0 0 1 18.5 8 3.8 3.8 0 0 1 18 15"/><path d="M13 12l-3 4h3l-2 4"/>',
    wind: '<path d="M3 8h10a2.5 2.5 0 1 0-2.5-2.5M3 12h15a2.5 2.5 0 1 1-2.5 2.5M3 16h9a2 2 0 1 1-2 2"/>',
    stream: '<path d="M4 5c3 0 3 2 6 2s3-2 6-2M4 10c3 0 3 2 6 2s3-2 6-2M4 15c3 0 3 2 6 2s3-2 6-2M4 20c3 0 3 1.5 6 1.5"/>',
    forest: '<path d="M12 3l4 6h-2l3 5h-3l2 4H8l2-4H7l3-5H8z"/><path d="M12 18v3"/>',
    fire: '<path d="M12 3c1 3-2 4-2 7a2 2 0 0 0 4 0c0-1 0-2-1-3 3 1 4 4 4 6a5 5 0 0 1-10 0c0-4 3-6 5-10z"/>',
    fan: '<circle cx="12" cy="12" r="1.6"/><path d="M12 10.4c0-3 1-5 3-5s2.5 3 0 5M13.6 12c3 0 5 1 5 3s-3 2.5-5 0M10.4 12c-3 0-5-1-5-3s3-2.5 5 0M12 13.6c0 3-1 5-3 5s-2.5-3 0-5"/>',
    white: '<path d="M3 12h1.5M6 9v6M9 6v12M12 10v4M15 4v16M18 8v8M21 11v2"/>',
    pink: '<path d="M3 12h2l2-5 3 12 3-16 3 12 2-3h3"/>',
    brown: '<path d="M3 14c3 0 3-4 6-4s3 4 6 4 3-4 6-4M3 18c3 0 3-2 6-2s3 2 6 2 3-2 6-2"/>',
  };
  // wrap a stored path in a real <svg> so it actually renders
  const ambIcon = (key) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (AMBIENT_ICONS[key] || '') + '</svg>';
  const Ambient = (function () {
    const BREAK_DUCK = 0.22;      // master level during a break (gentle reduce, not full stop)
    const FADE_IN = 0.6, FADE_OUT = 0.8;
    let duck = 1;
    // Each sound is a plain looping <audio> element; the mix is done by setting el.volume
    // (per-sound × master × break-duck). No Web Audio routing — that mutes file:// media.
    const st = {};                 // key -> {el, mix, playing, loading, _raf}
    AMBIENT_SOUNDS.forEach(s => { st[s.key] = { el: null, mix: getMix(s.key), playing: false, loading: false, _raf: 0 }; });

    function getMasterVol() { return Math.max(0, Math.min(100, parseInt(localStorage.getItem('pomo-noise-vol') ?? '70', 10))); }
    function getMix(key) {
      try { const m = JSON.parse(localStorage.getItem('pomo-noise-mix') || '{}'); return (key in m) ? Math.max(0, Math.min(100, m[key])) : 70; }
      catch { return 70; }
    }
    function saveMix() { const m = {}; for (const k in st) m[k] = st[k].mix; localStorage.setItem('pomo-noise-mix', JSON.stringify(m)); }
    function getOn() { try { return JSON.parse(localStorage.getItem('pomo-noise-on') || '[]'); } catch { return []; } }
    function getLast() { try { return JSON.parse(localStorage.getItem('pomo-noise-last') || '[]'); } catch { return []; } }
    function saveOn() { const on = Object.keys(st).filter(k => st[k].playing); localStorage.setItem('pomo-noise-on', JSON.stringify(on)); if (on.length) localStorage.setItem('pomo-noise-last', JSON.stringify(on)); }

    // sleep timer — auto fade-out after N minutes of activity
    let sleepMin = (function () { const v = parseInt(localStorage.getItem('pomo-noise-sleep') || '0', 10); return isNaN(v) ? 0 : v; })(), sleepT = 0;
    function clearSleep() { if (sleepT) { clearTimeout(sleepT); sleepT = 0; } }
    function startSleep() { clearSleep(); if (sleepMin > 0) sleepT = setTimeout(() => { stopAll(); }, sleepMin * 60000); }
    function setSleep(m) { sleepMin = Math.max(0, m | 0); localStorage.setItem('pomo-noise-sleep', String(sleepMin)); if (sleepMin > 0 && Object.keys(st).some(k => st[k].playing)) startSleep(); else clearSleep(); notify(); }

    // Media Session — lock-screen / notification play-pause
    function anyPlaying() { return Object.keys(st).some(k => st[k].playing); }
    function updateMS() {
      if (!('mediaSession' in navigator)) return;
      const anyOn = anyPlaying();
      if (!anyOn && alarmMode !== 'idle') { updateTimerMediaSession(); return; }
      try {
        navigator.mediaSession.playbackState = anyOn ? 'playing' : 'paused';
        if (anyOn) navigator.mediaSession.metadata = new MediaMetadata({ title: 'صداهای محیط', artist: 'پومودورو', album: 'تمرکز عمیق' });
      } catch {}
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => {
          if (isIOS && S.timer.running && !anyPlaying()) startKeepAlive();
          else playSaved();
        });
        navigator.mediaSession.setActionHandler('pause', () => { if (anyPlaying()) stopAll(); });
        navigator.mediaSession.setActionHandler('stop', () => { if (anyPlaying()) stopAll(); });
      } catch {}
    }

    function eff(s) { return Math.max(0, Math.min(1, (s.mix / 100) * (getMasterVol() / 100) * 0.9 * duck)); }
    function ensure(key) {
      const s = st[key]; if (s.el) return s;
      const def = AMBIENT_SOUNDS.find(x => x.key === key);
      const el = new Audio(def.src); el.loop = true; el.preload = 'auto'; el.volume = 0.0001;
      s.el = el; return s;
    }
    function ramp(s, target, secs) {
      const el = s.el; if (!el) return;
      cancelAnimationFrame(s._raf);
      const from = el.volume, t0 = performance.now();
      if (secs <= 0) { el.volume = Math.max(0.0001, target); return; }
      const step = (now) => {
        const p = Math.min(1, (now - t0) / (secs * 1000));
        el.volume = Math.max(0.0001, from + (target - from) * p);
        if (p < 1) s._raf = requestAnimationFrame(step);
      };
      s._raf = requestAnimationFrame(step);
    }
    function play(key) {
      const s = st[key]; if (!s || s.playing) return;
      ensure(key);
      s.playing = true;
      s.el.volume = 0.0001;
      const pr = s.el.play();
      if (pr && pr.catch) pr.catch(() => { s.playing = false; notify(); });
      ramp(s, eff(s), FADE_IN);
      if (sleepMin > 0) startSleep();
      saveOn(); notify(); updateMS();
    }
    function stop(key) {
      const s = st[key]; if (!s || !s.playing) return;
      s.playing = false;
      const el = s.el;
      ramp(s, 0.0001, FADE_OUT);
      setTimeout(() => { if (!st[key].playing) { try { el.pause(); } catch {} } }, (FADE_OUT + 0.1) * 1000);
      saveOn(); notify(); updateMS();
    }
    function toggle(key) { if (st[key].playing) stop(key); else play(key); }
    function setMix(key, v) {
      const s = st[key]; if (!s) return;
      s.mix = Math.max(0, Math.min(100, v)); saveMix();
      if (s.playing) ramp(s, eff(s), 0.06);
    }
    function setMaster(v) {
      localStorage.setItem('pomo-noise-vol', String(v));
      for (const k in st) { const s = st[k]; if (s.playing) ramp(s, eff(s), 0.06); }
    }
    function applyDuck() { for (const k in st) { const s = st[k]; if (s.playing) ramp(s, eff(s), 1.0); } }
    function stopAll() { Object.keys(st).forEach(k => { if (st[k].playing) stop(k); }); clearSleep(); }
    function playSet(keys) { (keys || []).forEach(k => { if (st[k] && !st[k].playing) play(k); }); }
    function playSaved() { const on = getOn(); playSet(on.length ? on : getLast()); }
    function resumeSaved() {
      if (!S.settings.autoAmbient) return;
      playSaved();
    }
    // called by the timer whenever the phase or run-state changes
    function setPhase(mode, running) {
      if (!S.settings.autoAmbient) { return; }
      const isBreak = mode === 'short' || mode === 'long';
      const nd = isBreak ? BREAK_DUCK : 1;
      if (nd !== duck) { duck = nd; applyDuck(); }
      if (!isBreak && running) resumeSaved();
    }
    let cb = null; function onNotify(fn) { cb = fn; } function notify() { cb && cb(); }
    return { play, stop, toggle, setMix, setMaster, stopAll, setPhase, resumeSaved, playSaved, setSleep, getSleep: () => sleepMin, onNotify, anyPlaying, isPlaying: k => !!(st[k] && st[k].playing), isLoading: k => !!(st[k] && st[k].loading), getMix: k => st[k].mix, master: getMasterVol };
  })();

  // ---------- Timer logic ----------
  function resetTimer(m) {
    S.timer.mode = m;
    S.timer.running = false;
    S.timer.endAt = null;
    S.timer.span = dur(m);
    S.timer.remaining = dur(m);
  }
  function start(preserveRing = false) {
    if (!preserveRing) stopRing();
    if (S.timer.remaining <= 0) S.timer.remaining = dur(S.timer.mode);
    // absolute instant on the shared server clock — every device derives the same countdown
    S.timer.endAt = now() + S.timer.remaining * 1000;
    S.timer.span = S.timer.remaining;
    S.timer.running = true;
    S.timer.sid = `${S.timer.mode}-${S.timer.endAt}-${Math.random().toString(36).slice(2, 7)}`;
    if (isIOS && !preserveRing) startKeepAlive();
    unlockAudio(); // unlock audio on user gesture so the alarm can play later
    primeAlarmEl(); // pre-synthesize chime WAV so it is ready instantaneously at completion
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {}
    Ambient.setPhase(S.timer.mode, true);
    save(); render();
  }
  function pause() {
    stopRing();
    S.timer.remaining = remaining();
    S.timer.running = false;
    S.timer.endAt = null;
    stopKeepAlive();
    save(); render();
  }
  function nextMode(m) {
    if (m === 'work') { S.timer.cycle++; return S.timer.cycle % S.settings.interval === 0 ? 'long' : 'short'; }
    if (m === 'long') S.timer.cycle = 0;
    return 'work';
  }
  function complete(silent = false) {
    const m = S.timer.mode;
    // sessions created before this version have no id — mint one so it still counts exactly once
    const sid = S.timer.sid || (S.timer.sid = `${m}-${Math.round(now() / 1000)}-legacy`);
    // credit the finished block once, no matter how many devices notice it ending
    const fresh = m === 'work' && sid && S.credited !== sid;
    if (fresh) {
      S.credited = sid;
      const k = dayKey();
      const mins = Math.max(1, Math.round((S.timer.span || dur(m)) / 60));
      const h = S.history[k] || { pomos: 0, minutes: 0 };
      h.pomos++; h.minutes += mins;
      S.history[k] = h;
      const t = S.tasks.find(x => x.id === S.activeTask);
      if (t) t.pomos = (t.pomos || 0) + 1;
      S.sessions.push({ ts: now(), min: mins, task: t ? t.id : null, text: t ? t.text : null });
      if (S.sessions.length > 1500) S.sessions = S.sessions.slice(-1500);
    }
    const next = nextMode(m);
    if (!silent) { ring(m); }
    resetTimer(next);
    S.view = next;
    if (!silent && S.settings.autoStart) start(true);
    else if (alarmMode === 'keepalive') stopKeepAlive();
    Ambient.setPhase(S.timer.mode, S.timer.running);
    save(); render();
  }

  // Resume after reopen: if a session finished while the app was closed, credit it.
  if (S.timer.running && S.timer.endAt <= now()) complete(true);

  setInterval(() => {
    if (!S.timer.running) return;
    if (remaining() <= 0) complete(); else renderTime();
  }, 250);

  // ---------- Live merge with the user's other devices ----------
  const mergeHistory = (a, b) => {
    const out = { ...(a || {}) };
    for (const [k, h] of Object.entries(b || {})) {
      const cur = out[k] || { pomos: 0, minutes: 0 };
      // never double count the same day across devices
      out[k] = { pomos: Math.max(cur.pomos, h.pomos || 0), minutes: Math.max(cur.minutes, h.minutes || 0) };
    }
    return out;
  };
  const mergeSessions = (a, b) => {
    const m = new Map();
    (a || []).concat(b || []).forEach((s) => { if (s && s.ts) m.set(`${s.ts}|${s.task || ''}`, s); });
    return [...m.values()].sort((x, y) => x.ts - y.ts).slice(-1500);
  };
  const mergeTasks = (local, remote, tomb) => {
    const dead = new Set(tomb || []);
    const r = (remote || []).filter((t) => t && t.id && !dead.has(t.id));
    const rids = new Set(r.map((t) => t.id));
    const fresh = (local || []).filter((t) => t && t.id && !dead.has(t.id) && !rids.has(t.id));
    return r.concat(fresh);
  };
  const mergeFolders = (local, remote) => {
    const m = new Map();
    (local || []).concat(remote || []).forEach((f) => { if (f && f.id) m.set(f.id, f); });
    return [...m.values()];
  };

  if (cloud.onRemote) cloud.onRemote((r) => {
    const rs = r.savedAt || 0;
    if (rs <= (S.savedAt || 0) + 500) return;          // what we hold is the same or newer
    const tomb = [...new Set([...(S.tomb || []), ...(r.tomb || [])])].slice(-200);
    const renaming = editing !== null;
    S.settings = { ...S.settings, ...(r.settings || {}) };
    S.history = mergeHistory(S.history, r.history);
    S.sessions = mergeSessions(S.sessions, r.sessions);
    S.tomb = tomb;
    S.tasks = mergeTasks(S.tasks, r.tasks, tomb);
    S.folders = mergeFolders(S.folders, r.folders);
    S.timer = { ...S.timer, ...(r.timer || {}) };
    S.activeTask = r.activeTask !== undefined ? r.activeTask : S.activeTask;
    S.credited = r.credited || S.credited;
    S.savedAt = rs;
    lastSyncAt = now();
    statsDirty = true;
    if (!S.tasks.find((t) => t.id === S.activeTask)) S.activeTask = null;
    if (!S.timer.running) stopKeepAlive();
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { mem[KEY] = S; }
    if (!renaming && !dragging) render(); else renderTime();
  });

  // ---------- Rendering ----------
  function renderTime() {
    const active = onActive();
    const r = active ? remaining() : dur(S.view);
    $('time').textContent = fmt(r);
    $('bar').style.strokeDashoffset = C * (1 - r / dur(S.view));
    // tab title: show only break countdown, never the focus time
    document.title = (S.timer.running && S.timer.mode !== 'work')
      ? `${fmt(remaining())} · ${labels[S.timer.mode]}`
      : 'پومودورو';
    if (!active && inProgress()) {
      $('resume').innerHTML = `${S.timer.running ? '▶' : '❚❚'} ${labels[S.timer.mode]} <b>${fmt(remaining())}</b> — بازگشت`;
    }
  }
  function render() {
    const b = document.body, active = onActive();
    b.classList.remove('m-work', 'm-short', 'm-long', 'a-work', 'a-short', 'a-long');
    b.classList.add('m-' + S.view, 'a-' + S.timer.mode);
    b.classList.toggle('tinted', S.timer.running && S.settings.bgChange);
    applyTheme();

    document.querySelectorAll('#modes button').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.m === S.view);
      const live = btn.dataset.m === S.timer.mode && S.timer.running;
      let dot = btn.querySelector('.live');
      if (live && !dot) { dot = document.createElement('span'); dot.className = 'live'; btn.appendChild(dot); }
      if (!live && dot) dot.remove();
    });

    const partial = active && S.timer.remaining < dur(S.timer.mode);
    $('toggle').textContent = active && S.timer.running ? 'توقف' : (partial ? 'ادامه' : 'شروع');
    $('label').textContent = active
      ? (S.timer.running ? labels[S.view] : (partial ? 'متوقف' : 'آماده'))
      : labels[S.view];
    $('reset').disabled = !active || !inProgress();
    $('skip').disabled = !active;
    $('resume').classList.toggle('show', !active && inProgress());

    const dots = $('dots'); dots.innerHTML = '';
    const done = S.timer.cycle % S.settings.interval || (S.timer.cycle && S.timer.mode === 'long' ? S.settings.interval : 0);
    for (let i = 0; i < S.settings.interval; i++) {
      const s = document.createElement('span'); if (i < done) s.className = 'f'; dots.appendChild(s);
    }
    const t = S.tasks.find(x => x.id === S.activeTask);
    $('current').textContent = t ? `در حال انجام: ${t.text}` : '';
    renderTime(); renderTasks(); renderStats(); renderSettings();
  }
  let editing = null; // id of task being renamed
  let dragging = null;
  let dragJustEnded = false;
  let newTaskFolder = null;   // folder id for the next task added from the input
  const updateFolderPick = () => {
    const btn = $('folderPick'), lab = $('folderPickLabel');
    if (!btn) return;
    const f = folderById(newTaskFolder);
    lab.textContent = f ? f.name : 'بدون پوشه';
    btn.classList.toggle('has', !!f);
  };
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const tombstone = (id) => { if (id && !S.tomb.includes(id) && S.tomb.length < 200) S.tomb.push(id); };

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const folderById = (id) => (S.folders || []).find((f) => f.id === id) || null;
  const IC = {
    folder: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    folderOff: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 3l18 18" opacity=".55"/></svg>',
    chev: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
    plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    pen: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
    trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/></svg>',
    move: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5 12 11l2.5 2.5" opacity=".9"/></svg>'
  };

  // ---------- folder popover menu ----------
  let menuEl = null;
  function onDocDown(e) { if (menuEl && !menuEl.contains(e.target) && !e.target.closest('[data-anchor]')) closeMenu(); }
  function closeMenu() {
    if (!menuEl) return;
    const m = menuEl; menuEl = null;
    m.classList.remove('show'); setTimeout(() => m.remove(), 170);
    document.removeEventListener('pointerdown', onDocDown, true);
  }
  function openMenu(anchor, build) {
    closeMenu();
    const m = document.createElement('div');
    m.className = 'menu'; m.setAttribute('data-anchor', '');
    build(m);
    document.body.appendChild(m);
    menuEl = m;
    const r = anchor.getBoundingClientRect();
    const mw = m.offsetWidth || 190, mh = m.offsetHeight || 180;
    let left = Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8));
    let top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    m.style.left = left + 'px'; m.style.top = top + 'px';
    requestAnimationFrame(() => m.classList.add('show'));
    setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 0);
  }
  function folderMenu(anchor, currentId, onPick) {
    openMenu(anchor, (m) => {
      m.innerHTML = '<div class="mtitle">انتخاب پوشه</div>';
      const row = (id, label, icon) => {
        const b = document.createElement('button');
        if (currentId === id) b.className = 'on';
        b.innerHTML = icon + '<span class="mnm">' + esc(label) + '</span>' + (currentId === id ? IC.check : '');
        b.onclick = () => { closeMenu(); onPick(id); };
        m.appendChild(b);
      };
      row(null, 'بدون پوشه', IC.folderOff);
      (S.folders || []).forEach((f) => row(f.id, f.name, IC.folder));
      const sep = document.createElement('div'); sep.className = 'sep'; m.appendChild(sep);
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;gap:6px;padding:4px 6px 6px';
      wrap.innerHTML = '<input type="text" maxlength="20" placeholder="پوشهٔ جدید…" style="flex:1;min-width:0;border-bottom:1.5px solid var(--line);padding:7px 4px;font:inherit;font-size:13px;background:transparent;color:var(--text);outline:none" />' +
        '<button class="new" title="ساخت" style="width:36px;border-radius:9px;background:var(--accent);color:#fff;border:0;cursor:pointer;font-size:19px;line-height:1">+</button>';
      const inp = wrap.querySelector('input'), btn = wrap.querySelector('button');
      const create = () => {
        const name = inp.value.trim().slice(0, 20);
        if (!name) { inp.focus(); return; }
        const f = { id: uid(), name, collapsed: false };
        S.folders.push(f); save();
        closeMenu(); onPick(f.id);
      };
      btn.onclick = create;
      inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); create(); } };
      inp.onclick = (e) => e.stopPropagation();
      m.appendChild(wrap);
      setTimeout(() => { try { inp.focus(); } catch {} }, 130);
    });
  }

  function renderTasks() {
    $('drawer').classList.toggle('open', !!S.drawer);
    const left = S.tasks.filter(t => !t.done).length;
    $('taskCount').textContent = left ? fa(left) : '';
    const ul = $('taskList');
    ul.innerHTML = '';
    if (!S.tasks.length && !(S.folders || []).length) { ul.innerHTML = '<li class="empty muted">کاری اضافه نشده</li>'; return; }
    const loose = S.tasks.filter(t => !t.folder || !folderById(t.folder));
    loose.forEach(t => ul.appendChild(taskNode(t, null)));
    (S.folders || []).forEach(f => {
      const kids = S.tasks.filter(t => t.folder === f.id);
      ul.appendChild(folderNode(f, kids));
      if (!f.collapsed) kids.forEach(t => ul.appendChild(taskNode(t, f.id)));
    });
    updateFolderPick();
  }

  function folderNode(f, kids) {
    const li = document.createElement('li');
    const done = kids.filter(k => k.done).length;
    li.className = 'folder' + (f.collapsed ? ' collapsed' : '');
    li.dataset.fid = f.id;
    li.innerHTML = `<span class="grip fgrip" tabindex="0" role="button" title="جابه‌جایی پوشه"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg></span>
      <span class="fc">${IC.folder}</span>
      <span class="fname"><span class="chev">${IC.chev}</span><span class="nm"></span><span class="fcount${done === kids.length && kids.length ? ' alldone' : ''}">${fa(done)}/${fa(kids.length)}</span></span>
      <button class="fbtn add" title="افزودن کار به این پوشه">${IC.plus}</button>
      <button class="fbtn ren" title="تغییر نام پوشه">${IC.pen}</button>
      <button class="fbtn rm" title="حذف پوشه">${IC.trash}</button>`;
    li.querySelector('.nm').textContent = f.name;
    li.querySelector('.fname').onclick = () => { f.collapsed = !f.collapsed; save(); renderTasks(); };
    const fgrip = li.querySelector('.fgrip');
    fgrip.onclick = (e) => e.stopPropagation();
    fgrip.onpointerdown = (e) => {
      const unit = [li, ...kids.map(k => li.parentElement.querySelector(`li.task[data-id="${k.id}"]`)).filter(Boolean)];
      startDrag(e, li, unit, true);
    };
    li.querySelector('.add').onclick = () => {
      newTaskFolder = f.id; f.collapsed = false; save(); updateFolderPick(); renderTasks(); $('taskInput').focus();
    };
    li.querySelector('.ren').onclick = () => {
      const nm = li.querySelector('.nm');
      const inp = document.createElement('input');
      inp.type = 'text'; inp.value = f.name; inp.maxLength = 20;
      inp.style.cssText = 'flex:1;min-width:0;font:inherit;font-weight:700;font-size:14.5px;color:var(--text);background:var(--bg0);border:1.5px solid var(--accent);border-radius:8px;padding:4px 8px;outline:none';
      nm.replaceWith(inp); inp.focus(); inp.select();
      const commit = () => { const v = inp.value.trim().slice(0, 20); if (v) f.name = v; save(); renderTasks(); };
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.stopPropagation(); renderTasks(); } };
      inp.onblur = commit;
      inp.onclick = (e) => e.stopPropagation();
    };
    const rmBtn = li.querySelector('.rm');
    rmBtn.onclick = (e) => {
      e.stopPropagation();
      if (rmBtn.classList.contains('confirm')) {
        kids.forEach(k => tombstone(k.id));
        S.tasks = S.tasks.filter(t => t.folder !== f.id);
        S.folders = S.folders.filter(x => x.id !== f.id);
        if (newTaskFolder === f.id) newTaskFolder = null;
        if (S.activeTask && !S.tasks.find(t => t.id === S.activeTask)) S.activeTask = null;
        save(); render();
      } else {
        rmBtn.classList.add('confirm'); rmBtn.textContent = 'حذف؟';
        clearTimeout(rmBtn._t);
        rmBtn._t = setTimeout(() => { rmBtn.classList.remove('confirm'); rmBtn.innerHTML = IC.trash; }, 3500);
      }
    };
    return li;
  }

  function taskNode(t, folderId) {
    const ul = $('taskList');
    const li = document.createElement('li');
    li.className = 'task' + (folderId ? ' in-folder' : '') + (t.done ? ' done' : '') + (t.id === S.activeTask ? ' active' : '');
    if (editing === t.id) {
      li.innerHTML = `<input type="text" class="t-edit" />`;
      const inp = li.querySelector('input');
      inp.value = t.text;
      const commit = (ok) => {
        if (editing !== t.id) return;
        const v = inp.value.trim();
        if (ok && v) t.text = v;
        editing = null; save(); render();
      };
      inp.onkeydown = (e) => { if (e.key === 'Enter') commit(true); if (e.key === 'Escape') { e.stopPropagation(); commit(false); } };
      inp.onblur = () => commit(true);
      inp.onclick = (e) => e.stopPropagation();
      setTimeout(() => { inp.focus(); inp.select(); });
      return li;
    }
    li.dataset.id = t.id;
    li.dataset.folder = t.folder || '';
    li.innerHTML = `<span class="grip" tabindex="0" role="button" title="جابه‌جایی (یا کلیدهای بالا/پایین)"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg></span><span class="chk">${t.done ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4"><path d="M5 12l5 5 9-10"/></svg>' : ''}</span>
      <span class="t"></span><span class="muted" style="font-size:14px">${t.pomos ? fa(t.pomos) + ' 🍅' : ''}</span>
      <button class="icon del mv" title="انتقال به پوشه">${IC.move}</button>
      <button class="icon del edit" title="ویرایش"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
      <button class="icon del rm" title="حذف"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    li.querySelector('.t').textContent = t.text;
    li.querySelector('.chk').onclick = (e) => { e.stopPropagation(); t.done = !t.done; if (t.done && S.activeTask === t.id) S.activeTask = null; save(); render(); };
    const grip = li.querySelector('.grip');
    grip.onclick = (e) => e.stopPropagation();
    grip.onpointerdown = (e) => startDrag(e, li, [li], false);
    grip.onkeydown = (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault(); e.stopPropagation();
      const from = S.tasks.findIndex(x => x.id === t.id);
      const to = from + (e.key === 'ArrowUp' ? -1 : 1);
      if (from < 0 || to < 0 || to >= S.tasks.length) return;
      S.tasks.splice(to, 0, S.tasks.splice(from, 1)[0]);
      save(); renderTasks();
      const g = ul.querySelector(`li[data-id="${t.id}"] .grip`);
      if (g) g.focus();
    };
    li.querySelector('.mv').onclick = (e) => {
      e.stopPropagation();
      folderMenu(e.currentTarget, t.folder || null, (id) => {
        t.folder = id || null;
        if (id && folderById(id)) folderById(id).collapsed = false;
        save(); render();
      });
    };
    li.querySelector('.rm').onclick = (e) => {
      e.stopPropagation();
      tombstone(t.id);
      S.tasks = S.tasks.filter(x => x.id !== t.id);
      if (S.activeTask === t.id) S.activeTask = null;
      save(); render();
    };
    li.querySelector('.edit').onclick = (e) => { e.stopPropagation(); editing = t.id; renderTasks(); };
    li.ondblclick = (e) => { e.preventDefault(); editing = t.id; renderTasks(); };
    li.onclick = () => {
      if (dragJustEnded) return;
      if (t.done) return;
      S.activeTask = S.activeTask === t.id ? null : t.id;
      save(); render();
    };
    return li;
  }

  // ---------- Drag: floating ghost + FLIP shuffling + edge auto-scroll ----------
  // primary = the row the handle was grabbed on; unit = all rows that move together
  // (one task, or a folder header plus its child tasks).
  function startDrag(ev, primary, unit, isFolder) {
    if (dragging || ev.button > 0) return;
    ev.preventDefault(); ev.stopPropagation();
    const ul = $('taskList');
    unit = unit.filter(Boolean);
    const rect = primary.getBoundingClientRect();
    const grabX = ev.clientX - rect.left, grabY = ev.clientY - rect.top;
    const unitSet = new Set(unit);

    const ghost = primary.cloneNode(true);
    ghost.className = primary.className + (isFolder ? ' folder-ghost' : ' task-ghost');
    ghost.removeAttribute('data-id'); ghost.removeAttribute('data-fid');
    ghost.style.cssText += `;width:${rect.width}px;height:${rect.height}px;left:${rect.left}px;top:${rect.top}px;`;
    document.body.appendChild(ghost);
    primary.classList.add('lifted');
    unit.forEach(n => { if (n !== primary) n.classList.add('unit-hide'); });
    ul.classList.add('sorting');

    let moved = false, scale = 1, tilt = 0, vy = 0, lastY = ev.clientY, raf = 0, scrollDir = 0, scrollRaf = 0;
    let px = ev.clientX, py = ev.clientY;
    dragging = { primary, unit, isFolder };

    const paint = () => {
      ghost.style.transform =
        `translate3d(${px - grabX - rect.left}px, ${py - grabY - rect.top}px, 0) scale(${scale}) rotate(${tilt}deg)`;
    };
    requestAnimationFrame(() => { scale = isFolder ? 1.02 : 1.04; paint(); });

    const snapshot = () => {
      const m = new Map();
      [...ul.children].forEach(n => { if (!unitSet.has(n)) m.set(n, n.getBoundingClientRect().top); });
      return m;
    };
    const playFlip = (m) => {
      if (reduceMotion()) return;
      [...ul.children].forEach(n => {
        if (unitSet.has(n)) return;
        const prev = m.get(n);
        if (prev === undefined) return;
        const d = prev - n.getBoundingClientRect().top;
        if (Math.abs(d) < 1) return;
        n.classList.remove('flip');
        n.style.transition = 'none';
        n.style.transform = `translateY(${d}px)`;
        void n.offsetHeight;
        n.style.transition = '';
        n.classList.add('flip');
        n.style.transform = '';
        clearTimeout(n._ft);
        n._ft = setTimeout(() => n.classList.remove('flip'), 320);
      });
    };
    const nextNonUnit = () => { let s = unit[unit.length - 1].nextElementSibling; while (s && unitSet.has(s)) s = s.nextElementSibling; return s; };
    const reorder = () => {
      const others = [...ul.children].filter(n => !unitSet.has(n));
      let after = null;
      for (const n of others) {
        const r = n.getBoundingClientRect();
        if (py < r.top + r.height / 2) { after = n; break; }
      }
      if (nextNonUnit() === after) return;
      const before = snapshot();
      if (after) ul.insertBefore(unit[0], after); else ul.appendChild(unit[0]);
      let anchor = unit[0];
      for (let i = 1; i < unit.length; i++) { anchor.after(unit[i]); anchor = unit[i]; }
      playFlip(before);
      moved = true;
    };
    const scrollStep = () => {
      if (!scrollDir || !dragging) { scrollRaf = 0; return; }
      ul.scrollTop += scrollDir * 6;
      reorder();
      scrollRaf = requestAnimationFrame(scrollStep);
    };
    const autoScroll = () => {
      const r = ul.getBoundingClientRect(), pad = 38;
      scrollDir = py < r.top + pad ? -1 : (py > r.bottom - pad ? 1 : 0);
      if (scrollDir && !scrollRaf) scrollRaf = requestAnimationFrame(scrollStep);
    };
    const onMove = (e) => {
      px = e.clientX; py = e.clientY;
      vy = vy * 0.65 + (e.clientY - lastY) * 0.35;
      lastY = e.clientY;
      tilt = Math.max(-3.2, Math.min(3.2, vy * 0.3));
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); });
      reorder(); autoScroll();
    };
    // rebuild S.folders order + S.tasks order + each task's folder from the visual rows
    const commitOrder = () => {
      const folders = [], tasks = [];
      let cur = null;
      [...ul.children].forEach((row) => {
        if (row.classList.contains('folder')) {
          cur = row.dataset.fid || null;
          const f = (S.folders || []).find(x => x.id === cur);
          if (f) folders.push(f);
        } else if (row.classList.contains('task') && row.dataset.id) {
          const t = S.tasks.find(x => x.id === row.dataset.id);
          if (t) { t.folder = (cur && folderById(cur)) ? cur : null; tasks.push(t); }
        }
      });
      if (folders.length === (S.folders || []).length) S.folders = folders;
      if (tasks.length === S.tasks.length) S.tasks = tasks;
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      cancelAnimationFrame(raf); cancelAnimationFrame(scrollRaf);
      const target = primary.getBoundingClientRect();
      ghost.classList.add('go');
      ghost.style.transform =
        `translate3d(${target.left - rect.left}px, ${target.top - rect.top}px, 0) scale(1) rotate(0deg)`;
      unit.forEach(n => { n.classList.remove('lifted', 'unit-hide'); n.classList.add('settle'); setTimeout(() => n.classList.remove('settle'), 320); });
      const kill = () => ghost.remove();
      ghost.addEventListener('transitionend', kill, { once: true });
      setTimeout(kill, 360);
      ul.classList.remove('sorting');
      dragging = null;
      if (moved) {
        commitOrder();
        save();
        dragJustEnded = true;
        setTimeout(() => { dragJustEnded = false; }, 160);
      }
      renderTasks();
    };
    const cancel = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      cancelAnimationFrame(raf); cancelAnimationFrame(scrollRaf);
      ghost.classList.add('go'); ghost.style.opacity = '0';
      setTimeout(() => ghost.remove(), 200);
      unit.forEach(n => n.classList.remove('lifted', 'unit-hide'));
      ul.classList.remove('sorting');
      dragging = null;
      renderTasks();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
  }
  const WD = ['شنبه', 'یک‌شنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
  const parseKey = (k) => { const [y, m, d] = String(k).split('-').map(Number); return Date.UTC(y || 1970, (m || 1) - 1, d || 1); };
  const durTxt = (m) => m >= 60 ? `${fa(Math.floor(m / 60))}س${m % 60 ? ' ' + fa(m % 60) + 'د' : ''}` : `${fa(Math.round(m))} دقیقه`;
  const longDate = (d) => d.toLocaleDateString('fa-IR', { weekday: 'long', day: 'numeric', month: 'long' });

  function streaks() {
    const has = (k) => ((S.history || {})[k] || {}).pomos > 0;
    let cur = 0;
    const d = new Date(now());
    if (!has(dayKey(d))) d.setDate(d.getDate() - 1);
    while (has(dayKey(d))) { cur++; d.setDate(d.getDate() - 1); }
    let best = 0, run = 0, prev = null;
    Object.keys(S.history || {}).sort().forEach((k) => {
      if (!has(k)) { run = 0; prev = null; return; }
      run = (prev && parseKey(k) - parseKey(prev) === 864e5) ? run + 1 : 1;
      prev = k; best = Math.max(best, run);
    });
    return { cur, best };
  }

  function renderStats() {
    if (!$('m-stats').classList.contains('open') || !statsDirty) return;
    statsDirty = false;
    buildStats();
  }

  // sliding indicator for the segmented controls
  const moveInd = (seg) => {
    if (!seg) return;
    const ind = seg.querySelector('.ind'), on = seg.querySelector('button.on');
    if (!ind || !on || !on.offsetWidth) return;
    ind.style.width = on.offsetWidth + 'px';
    ind.style.transform = `translateX(${on.offsetLeft}px)`;
  };

  const RC7 = 2 * Math.PI * 42;
  function barsHTML(rows, max, goal) {
    return rows.map((x) => {
      const tip = `${longDate(x.d)} · ${fa(x.pomos)} پومودورو · ${fa(x.min)} دقیقه`;
      return `<div class="col${x.today ? ' today' : ''}${x.pomos ? '' : ' z'}" data-tip="${tip}"><div class="b" style="height:${x.pomos ? Math.max(5, (x.pomos / max) * 100) : 0}%"></div></div>`;
    }).join('') + (goal ? `<div class="gl" style="bottom:${Math.min(98, (goal / max) * 100)}%"><span>هدف ${fa(goal)}</span></div>` : '');
  }
  const dayRows = (n) => {
    const rows = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now()); d.setDate(d.getDate() - i); d.setHours(0, 0, 0, 0);
      const h = (S.history || {})[dayKey(d)] || {};
      rows.push({ d, k: dayKey(d), pomos: h.pomos || 0, min: h.minutes || 0, today: i === 0 });
    }
    return rows;
  };

  function buildStats() {
    const adv = S.settings.statsMode === 'adv';
    document.querySelector('#m-stats .sheet').classList.toggle('narrow', !adv);
    $('v-simple').hidden = adv;
    $('v-adv').hidden = !adv;
    if (adv) { buildAdv(); moveInd($('statRange')); }
    else buildSimple();
    moveInd($('statMode'));
  }

  function buildSimple() {
    const fx = simpleFx; simpleFx = false;
    const th = (S.history || {})[dayKey()] || {};
    const todayP = th.pomos || 0, todayM = th.minutes || 0;
    const st = streaks();
    // animated number when opening, direct otherwise
    const put = (el, to, suf) => { if (!el) return; if (fx) countUp(el, to, suf || ''); else el.textContent = fa(to) + (suf || ''); };
    put($('sToday'), todayP, '');
    put($('sMin'), todayM, '');
    put($('sStreak'), st.cur, ' روز');
    // goal ring (third card)
    const goal = S.settings.dailyGoal || 0, arc = $('sGoalArc'), C = 2 * Math.PI * 20;
    const pct = goal > 0 ? Math.min(1, todayP / goal) : 0;
    arc.style.strokeDasharray = C.toFixed(2);
    arc.style.strokeDashoffset = (C * (1 - pct)).toFixed(2);
    $('sGoalPct').textContent = goal > 0 ? fa(Math.round(pct * 100)) + '٪' : '—';
    $('sGoalSub').textContent = goal > 0 ? (todayP >= goal ? 'هدف کامل شد' : `${fa(todayP)}/${fa(goal)} هدف`) : 'هدف خاموش';
    // 7-day chart: clickable columns, grow-in on open
    const rows = dayRows(7);
    const max = Math.max(1, ...rows.map(x => x.pomos));
    $('chart7').innerHTML = rows.map((x) => {
      const tip = `${longDate(x.d)} · ${fa(x.pomos)} پومودورو · ${fa(x.min)} دقیقه · بزن تا در تقویم باز شود`;
      const h = x.pomos ? Math.max(10, (x.pomos / max) * 64) : 3;
      return `<div class="col${x.today ? ' today' : ''}" data-tip="${tip}" data-k="${dayKey(x.d)}"><span class="v">${x.pomos ? fa(x.pomos) : ''}</span><div class="b" style="height:${h}%"></div><span class="d">${x.d.toLocaleDateString('fa-IR', { weekday: 'narrow' })}</span></div>`;
    }).join('');
    $('chart7').classList.toggle('reveal', !!fx);
  }

  // count-up a number in Persian digits with easing
  function countUp(el, to, suf) {
    suf = suf || '';
    if (!to || to <= 0) { el.textContent = fa(0) + suf; return; }
    const dur = 650, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fa(Math.round(to * e)) + suf;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // jump to a specific day in the calendar and open it
  function openCalAt(k) {
    if (!k) return;
    const [y, m, d] = k.split('-').map(Number);
    calSel = k; calAnchor = jFirst(noon(new Date(y, m - 1, d, 12)));
    closeModals(); $('m-cal').classList.add('open'); renderCal();
  }

  function buildAdv() {
    const todayK = dayKey();
    const histKeys = Object.keys(S.history || {}).sort();
    const totalPomos = histKeys.reduce((a, k) => a + ((S.history[k] || {}).pomos || 0), 0);
    const goal = S.settings.dailyGoal || 0;
    $('noStats').classList.toggle('show', totalPomos === 0);

    // ---------- range ----------
    let n = statRange;
    if (!n) {
      n = histKeys.length ? Math.round((parseKey(todayK) - parseKey(histKeys[0])) / 864e5) + 1 : 7;
      n = Math.max(7, Math.min(365, n));
    }
    const days = [];
    for (let i = n - 1; i >= 0; i--) { const d = new Date(now()); d.setDate(d.getDate() - i); days.push(d); }
    const firstDay = days[0]; firstDay.setHours(0, 0, 0, 0);
    const startTs = firstDay.getTime();
    const prevDay = new Date(startTs); prevDay.setDate(prevDay.getDate() - n);
    const kStart = parseKey(dayKey(startTs)), kPrev = parseKey(dayKey(prevDay.getTime()));

    const perDay = days.map((d, i) => {
      const h = (S.history || {})[dayKey(d)] || {};
      return { d, k: dayKey(d), pomos: h.pomos || 0, min: h.minutes || 0, today: i === days.length - 1 };
    });
    const pomos = perDay.reduce((a, x) => a + x.pomos, 0);
    const minutes = perDay.reduce((a, x) => a + x.min, 0);
    const activeDays = perDay.filter(x => x.pomos > 0).length;
    let prevPomos = 0;
    histKeys.forEach((k) => { const t = parseKey(k); if (t >= kPrev && t < kStart) prevPomos += (S.history[k].pomos || 0); });
    const sess = (S.sessions || []).filter(s => s && s.ts >= startTs);

    // ---------- comparison chip ----------
    const cmp = $('statCmp');
    if (!prevPomos) { cmp.className = 'cmp flat'; cmp.textContent = pomos ? 'شروع تازه ✦' : ''; }
    else {
      const pc = Math.round(((pomos - prevPomos) / prevPomos) * 100);
      cmp.className = 'cmp ' + (pc > 0 ? 'up' : pc < 0 ? 'down' : 'flat');
      cmp.textContent = (pc > 0 ? '▲ ' : pc < 0 ? '▼ ' : '= ') + fa(Math.abs(pc)) + '٪ نسبت به بازه قبل';
    }

    // ---------- KPI cards ----------
    const best = perDay.reduce((a, x) => (x.pomos > (a ? a.pomos : -1) ? x : a), null);
    const st = streaks();
    const doneTasks = (S.tasks || []).filter(t => t.done).length;
    const kpi = [
      { v: fa(pomos), l: 'پومودورو', c: 'var(--work)', s: `در ${fa(n)} روز` },
      { v: durTxt(minutes), l: 'زمان تمرکز', c: 'var(--short)', s: fa(Math.round(minutes / Math.max(1, activeDays))) + ' دقیقه در روزهای فعال' },
      { v: fa(Math.round((pomos / n) * 10) / 10).replace('.', '٫'), l: 'میانگین روزانه', c: 'var(--long)', s: fa(activeDays) + ' روز فعال' },
      { v: best && best.pomos ? fa(best.pomos) : '—', l: 'بهترین روز', c: 'var(--work)', s: best && best.pomos ? best.d.toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' }) : '' },
      { v: fa(st.cur), l: 'روز پیاپی', c: 'var(--short)', s: 'رکورد: ' + fa(st.best) + ' روز' },
      { v: fa(doneTasks), l: 'کار انجام‌شده', c: 'var(--long)', s: fa((S.tasks || []).filter(t => !t.done).length) + ' کار باقی‌مانده' },
      { v: fa(totalPomos), l: 'کل پومودوروها', c: 'var(--work)', s: 'همهٔ زمان‌ها' }
    ];
    $('statKpis').innerHTML = kpi.map(k =>
      `<div class="kpi" style="--c:${k.c}"><b>${k.v}</b><small>${k.l}</small>${k.s ? `<span class="sub">${k.s}</span>` : ''}</div>`).join('');

    // ---------- daily chart ----------
    const max = Math.max(1, ...perDay.map(x => x.pomos), goal);
    $('chart').innerHTML = barsHTML(perDay, max, goal);
    const ai = [0, Math.floor((perDay.length - 1) / 2), perDay.length - 1];
    $('chartAxis').innerHTML = ai.map((i, j) =>
      `<span>${i === ai[ai.length - 1] ? 'امروز' : perDay[i].d.toLocaleDateString('fa-IR', { day: 'numeric', month: 'short' })}</span>`).join('');
    $('chartSum').textContent = `${fa(pomos)} پومودورو · ${fa(activeDays)} روز فعال`;

    // ---------- focus hours ----------
    if (sess.length) {
      const byHour = new Array(24).fill(0);
      sess.forEach(s => { byHour[new Date(s.ts).getHours()] += s.min || 0; });
      const maxH = Math.max(1, ...byHour);
      const peak = byHour.indexOf(Math.max(...byHour));
      $('hours').innerHTML = byHour.map((v, i) =>
        `<div class="h${v ? (i === peak ? ' on' : '') : ' z'}" style="height:${v ? Math.max(8, (v / maxH) * 100) : 3}%" title="${fa(i)} تا ${fa(i + 1)} — ${fa(v)} دقیقه"></div>`).join('');
      $('peakHour').textContent = byHour[peak] ? `اوج: ${fa(peak)} تا ${fa(peak + 1)}` : '';
    } else {
      $('hours').innerHTML = '<div class="muted" style="font-size:13px;padding:24px 0;text-align:center;width:100%">نمودار ساعتی بعد از چند جلسه‌ی بعدی پر می‌شود</div>';
      $('peakHour').textContent = '';
    }

    // ---------- weekdays ----------
    const wdMin = new Array(7).fill(0);
    if (sess.length) sess.forEach(s => { wdMin[(new Date(s.ts).getDay() + 1) % 7] += s.min || 0; });
    else perDay.forEach(x => { wdMin[(x.d.getDay() + 1) % 7] += x.min; });
    const maxW = Math.max(1, ...wdMin);
    const bestW = wdMin.indexOf(Math.max(...wdMin));
    $('weekdays').innerHTML = WD.map((w, i) =>
      `<div class="r${wdMin[i] && i === bestW ? ' best' : ''}"><span>${w}</span><div class="bar"><i style="width:${(wdMin[i] / maxW) * 100}%"></i></div><b>${wdMin[i] ? fa(Math.round(wdMin[i])) : '—'}</b></div>`).join('');

    // ---------- 12 week heatmap ----------
    const wIdx = (new Date(now()).getDay() + 1) % 7;
    const hStart = new Date(now()); hStart.setDate(hStart.getDate() - wIdx - 11 * 7);
    let cols = '', heatTotal = 0;
    for (let w = 0; w < 12; w++) {
      let cells = '';
      for (let i = 0; i < 7; i++) {
        const d = new Date(hStart); d.setDate(hStart.getDate() + w * 7 + i);
        const k = dayKey(d.getTime());
        const p = ((S.history || {})[k] || {}).pomos || 0;
        heatTotal += p;
        const future = parseKey(k) > parseKey(todayK);
        const r = goal ? p / goal : p / 4;
        const lvl = p === 0 ? 0 : r >= 1.25 ? 4 : r >= 0.75 ? 3 : r >= 0.4 ? 2 : 1;
        cells += `<div class="c${future ? ' fut' : ''}" data-l="${lvl}" title="${longDate(d)} · ${fa(p)} پومودورو"></div>`;
      }
      cols += `<div class="wk">${cells}</div>`;
    }
    $('heat').innerHTML = `<div class="wkl">${WD.map(w => `<span>${w[0]}</span>`).join('')}</div>${cols}`;
    $('heatSum').textContent = goal ? `هر خانه = یک روز، رنگ بر اساس هدف ${fa(goal)} پومودورو` : '';

    // ---------- top tasks ----------
    const agg = new Map();
    if (sess.length) {
      sess.forEach(s => {
        const key = s.task || s.text || 'بی‌نام';
        const cur = agg.get(key) || { n: 0, min: 0, text: s.text };
        cur.n++; cur.min += s.min || 0; agg.set(key, cur);
      });
    } else {
      (S.tasks || []).forEach(t => { if (t.pomos) agg.set(t.id, { n: t.pomos, min: t.pomos * (S.settings.work || 25), text: t.text }); });
    }
    const top = [...agg.values()].sort((a, b) => b.n - a.n).slice(0, 5);
    $('topSum').textContent = top.length ? `${fa(top.length)} کار برتر` : '';
    if (top.length) {
      const maxT = top[0].n;
      $('topTasks').innerHTML = top.map(x =>
        `<div class="r"><div class="l"><span>${(x.text || 'کاری حذف‌شده').replace(/</g, '&lt;')}</span><b>${fa(x.n)} 🍅</b></div><div class="bar"><i style="width:${(x.n / maxT) * 100}%"></i></div></div>`).join('');
    } else {
      $('topTasks').innerHTML = '<div class="muted" style="font-size:13px">به هر کار پومودورو اختصاص بده تا اینجا رتبه‌بندی شود</div>';
    }

    // ---------- sessions log (all pomodoros with start & end time) ----------
    const allSess = (S.sessions || []).filter(s => s && s.ts).slice().sort((a, b) => b.ts - a.ts);
    $('logSum').textContent = allSess.length ? `${fa(allSess.length)} پومودورو` : '';
    if (allSess.length) {
      let html = '', lastDay = '';
      for (const s of allSess) {
        const sd = new Date(s.ts), dk = dayKey(s.ts);
        if (dk !== lastDay) { lastDay = dk; html += `<div class="logday">${longDate(sd)}</div>`; }
        // ts is the completion (end) instant — derive the start from the actual focused minutes
        const en = sd.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
        const st = new Date(s.ts - (s.min || 0) * 60000).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
        const nm = (s.text || 'پومودورو').replace(/</g, '&lt;');
        html += `<div class="logrow"><div class="lt"><span class="dot"></span><span class="nm">${nm}</span></div><div class="lr"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${st} — ${en}</div><b class="ld">${fa(s.min || 0)}د</b></div>`;
      }
      $('logList').innerHTML = html;
    } else {
      $('logList').innerHTML = '<div class="muted" style="font-size:13px;padding:16px 4px">هنوز پومودورویی تمام نشده تا اینجا ثبت شود.</div>';
    }

    // ---------- daily goal ----------
    const todayP = ((S.history || {})[todayK] || {}).pomos || 0;
    const hit = perDay.filter(x => goal && x.pomos >= goal).length;
    $('goalBar').style.width = Math.min(100, goal ? (todayP / goal) * 100 : 0) + '%';
    $('goalTxt').textContent = `${fa(todayP)} / ${fa(goal || 0)}`;
    $('goalHint').textContent = goal
      ? (todayP >= goal ? '✓ امروز هدفت را زدی' : `${fa(Math.max(0, goal - todayP))} پومودورو تا هدف امروز`) + ` · ${fa(hit)} از ${fa(n)} روز به هدف رسیدی`
      : 'برای دیدن پیشرفت، یک عدد برای هدف روزانه انتخاب کن.';

    // panes (the sheet never scrolls)
    document.querySelectorAll('#v-adv [data-p]').forEach(p => { p.hidden = p.dataset.p !== statTab; });
    moveInd($('statTab')); moveInd($('statRange'));
  }
  // ---------- Persian (Jalali) calendar ----------
  const JM = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  // Gregorian -> Jalali (pure arithmetic; does not depend on the browser's Intl calendar support)
  const jParts = (dt) => {
    const gy = dt.getFullYear(), gm = dt.getMonth() + 1, gd = dt.getDate();
    const g = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    const gy2 = gm > 2 ? gy + 1 : gy;
    let days = 355666 + 365 * gy + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) + gd + g[gm - 1];
    let jy = -1595 + 33 * Math.floor(days / 12053);
    days %= 12053;
    jy += 4 * Math.floor(days / 1461);
    days %= 1461;
    if (days > 365) { jy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
    const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
    const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
    return { year: jy, month: jm, day: jd };
  };
  const noon = (d) => { const x = new Date(d); x.setHours(12, 0, 0, 0); return x; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return noon(x); };
  const jFirst = (d) => addDays(d, -(jParts(d).day - 1));
  let calAnchor = null, calSel = null;
  const HOL_URL = (y) => `https://raw.githubusercontent.com/hasan-ahani/shamsi-holidays/main/holidays/${y}.json`;
  const holYears = {}; // jalali year -> { 'YYYY-MM-DD': { hol, ev[] } } | 'loading' | 'fail'
  function loadHolidays(y) {
    if (holYears[y]) return;
    const ck = 'pomo-hol-' + y;
    try {
      const c = JSON.parse(localStorage.getItem(ck) || 'null');
      if (c && c.map && Date.now() - c.at < 30 * 864e5) { holYears[y] = c.map; return; }
    } catch (e) {}
    holYears[y] = 'loading';
    fetch(HOL_URL(y)).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(arr => {
      const map = {};
      (arr || []).forEach(x => {
        const ev = (x.events || []).map(e => ({ t: String(e.description || '').replace(/\s*\[[^\]]*\]\s*$/, ''), h: !!e.is_holiday })).filter(e => e.t);
        if (ev.length) map[x.date] = { hol: !!x.is_holiday, ev };
      });
      holYears[y] = map;
      try { localStorage.setItem(ck, JSON.stringify({ at: Date.now(), map })); } catch (e) {}
      renderCal();
    }).catch(() => { holYears[y] = 'fail'; setTimeout(() => { if (holYears[y] === 'fail') delete holYears[y]; }, 60000); });
  }
  const holInfo = (jp) => {
    const m = holYears[jp.year];
    return m && typeof m === 'object' ? m[`${jp.year}-${pad(jp.month)}-${pad(jp.day)}`] : null;
  };
  function renderCal() {
    if (!$('calGrid')) return;
    if (!calAnchor) calAnchor = jFirst(noon(new Date(now())));
    const first = calAnchor, fp = jParts(first);
    loadHolidays(fp.year);
    $('calTitle').textContent = `${JM[fp.month - 1]} ${fa(fp.year)}`;
    const goal = +(S.settings.dailyGoal) || 0;
    const todayK = dayKey();
    const lead = (first.getDay() + 1) % 7; // Saturday-first
    let html = WD.map((w, i) => `<div class="wh${i === 6 ? ' fri' : ''}">${w[0]}</div>`).join('');
    for (let i = 0; i < lead; i++) html += '<div class="cd e"></div>';
    let tp = 0, tm = 0, active = 0;
    for (let d = first, n = 0; jParts(d).month === fp.month && n < 32; d = addDays(d, 1), n++) {
      const jp = jParts(d), k = dayKey(d), h = (S.history || {})[k] || {};
      const p = h.pomos || 0; tp += p; tm += h.minutes || 0; if (p) active++;
      const info = holInfo(jp);
      const hol = d.getDay() === 5 || (info && info.hol);
      const r = goal ? p / goal : p / 4;
      const lvl = p === 0 ? 0 : r >= 1.25 ? 4 : r >= 0.75 ? 3 : r >= 0.4 ? 2 : 1;
      const fut = parseKey(k) > parseKey(todayK);
      html += `<button type="button" class="cd${hol ? ' hol' : ''}${k === todayK ? ' today' : ''}${k === calSel ? ' sel' : ''}${fut ? ' fut' : ''}" data-k="${k}" data-l="${lvl}" title="${info ? info.ev.map(e => e.t).join('، ') : ''}">${fa(jp.day)}<small>${p ? fa(p) + '🍅' : ''}</small></button>`;
    }
    $('calGrid').innerHTML = html;
    $('calSum').textContent = tp ? `${fa(tp)} پومودورو · ${durTxt(tm)} · ${fa(active)} روز فعال` : 'در این ماه پومودورویی ثبت نشده';
    renderCalDay();
  }
  function renderCalDay() {
    const box = $('calDay'); if (!box) return;
    if (!calSel) { box.hidden = true; return; }
    box.hidden = false;
    const [y, m, dd] = calSel.split('-').map(Number);
    const d = new Date(y, m - 1, dd, 12), jp = jParts(d);
    const h = (S.history || {})[calSel] || {};
    const info = holInfo(jp);
    const evs = info ? info.ev.map(e => `<span class="ev${e.h ? ' h' : ''}">${e.t.replace(/</g, '&lt;')}</span>`).join('') : '';
    const sess = (S.sessions || []).filter(s => s && s.ts && dayKey(s.ts) === calSel).sort((a, b) => a.ts - b.ts);
    const rows = sess.map(s => {
      const en = new Date(s.ts).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
      const st = new Date(s.ts - (s.min || 0) * 60000).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
      return `<div class="logrow"><div class="lt"><span class="dot"></span><span class="nm">${(s.text || 'پومودورو').replace(/</g, '&lt;')}</span></div><div class="lr">${st} — ${en}</div><b class="ld">${fa(s.min || 0)}د</b></div>`;
    }).join('');
    box.innerHTML = `<div class="card-h">${longDate(d)} ${fa(jp.year)}<span class="muted">${fa(h.pomos || 0)} پومودورو · ${fa(h.minutes || 0)} دقیقه</span></div>${evs}${rows || '<div class="muted" style="font-size:13px">برای این روز جلسه‌ای ثبت نشده.</div>'}`;
  }
  (function bindCal() {
    const shift = (n) => {
      if (!calAnchor) calAnchor = jFirst(noon(new Date(now())));
      calAnchor = jFirst(addDays(calAnchor, n > 0 ? 31 : -1));
      renderCal();
    };
    $('calPrev').onclick = () => shift(-1);
    $('calNext').onclick = () => shift(1);
    $('calTitle').onclick = () => { calAnchor = jFirst(noon(new Date(now()))); calSel = dayKey(); renderCal(); };
    $('calGrid').onclick = (e) => {
      const b = e.target.closest('.cd[data-k]'); if (!b) return;
      calSel = b.dataset.k; renderCal();
    };
  })();

  function renderSettings() {
    document.querySelectorAll('[data-s]').forEach(i => { if (document.activeElement !== i) i.value = S.settings[i.dataset.s]; });
    document.querySelectorAll('[data-sw]').forEach(b => b.classList.toggle('on', !!S.settings[b.dataset.sw]));
    document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.th === S.settings.theme));
    document.querySelectorAll('#statMode button').forEach(b => b.classList.toggle('on', b.dataset.sm === (S.settings.statsMode || 'simple')));
    document.querySelectorAll('#chimeChips button').forEach(b => b.classList.toggle('on', b.dataset.c === (S.settings.chime || 'classic')));
    $('volume').value = S.settings.volume;
    $('volume').style.setProperty('--p', S.settings.volume);
    $('volVal').textContent = S.settings.volume ? fa(S.settings.volume) + '٪' : 'بی‌صدا';
    document.querySelectorAll('.num').forEach((w) => {
      const inp = w.querySelector('input'), v = parseInt(inp.value);
      w.querySelectorAll('.st').forEach(b => {
        b.disabled = isNaN(v) ? false : (+b.dataset.step > 0 ? v >= +inp.max : v <= +inp.min);
      });
    });
    moveInd($('themeSeg')); moveInd($('statMode')); moveInd($('setTab')); moveInd($('statTab'));
    const hint = $('syncHint');
    if (hint) {
      const c = typeof cloud.clock === 'function' ? (cloud.clock() || {}) : {};
      const off = typeof c === 'number' ? c : (c.off || 0);
      const secs = Math.round(Math.abs(off) / 100) / 10;
      const at = lastSyncAt ? new Date(lastSyncAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }) : '—';
      hint.textContent = `ساعت این دستگاه ${fa(secs)} ثانیه ${off >= 0 ? 'پیش‌تر' : 'عقب‌تر'} از سرور است و تایمر اصلاح می‌کند · آخرین همگام‌سازی ${at}`;
    }
  }

  // ---------- Events ----------
  $('toggle').onclick = () => {
    if (onActive()) return S.timer.running ? pause() : start();
    // starting a different mode replaces the previous session
    resetTimer(S.view); start();
  };
  $('reset').onclick = () => { stopRing(); resetTimer(S.timer.mode); stopKeepAlive(); save(); render(); };
  $('skip').onclick = () => { stopRing(); const n = nextMode(S.timer.mode); resetTimer(n); stopKeepAlive(); S.view = n; save(); render(); };
  $('resume').onclick = () => { S.view = S.timer.mode; save(); render(); };
  document.querySelectorAll('#modes button').forEach(b => b.onclick = () => {
    S.view = b.dataset.m;
    // if nothing is in progress, the idle session simply follows the selected tab
    if (!inProgress()) resetTimer(S.view);
    save(); render();
  });

  $('addForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('taskInput').value.trim(); if (!v) return;
    const fid = folderById(newTaskFolder) ? newTaskFolder : null;
    const t = { id: uid(), text: v, done: false, pomos: 0, folder: fid };
    S.tasks.push(t); if (!S.activeTask) S.activeTask = t.id;
    if (fid) folderById(fid).collapsed = false;
    $('taskInput').value = ''; save(); render();
  };
  $('folderPick').onclick = (e) => {
    e.preventDefault();
    folderMenu(e.currentTarget, newTaskFolder || null, (id) => { newTaskFolder = id || null; save(); updateFolderPick(); });
  };
  $('clearDone').onclick = () => {
    S.tasks.filter(t => t.done).forEach(t => tombstone(t.id));
    S.tasks = S.tasks.filter(t => !t.done);
    if (S.activeTask && !S.tasks.find(t => t.id === S.activeTask)) S.activeTask = null;
    save(); render();
  };

  // windows
  const openModal = (n) => {
    $('m-' + n).classList.add('open');
    if (n === 'stats') { S.settings.statsMode = 'simple'; document.querySelectorAll('#statMode button').forEach(b => b.classList.toggle('on', b.dataset.sm === 'simple')); moveInd($('statMode')); statsDirty = true; simpleFx = true; renderStats(); }
    if (n === 'cal') { calAnchor = jFirst(noon(new Date(now()))); calSel = dayKey(); renderCal(); }
    if (n === 'settings') { moveInd($('setTab')); moveInd($('themeSeg')); }
  };
  const closeModals = () => { closeMenu(); $('ctip').classList.remove('show'); document.querySelectorAll('.modal').forEach(m => m.classList.remove('open')); };
  document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openModal(b.dataset.open));
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModals);
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) closeModals(); }));
  const ch7 = $('chart7'); if (ch7) ch7.addEventListener('click', e => { const c = e.target.closest('.col[data-k]'); if (c) openCalAt(c.dataset.k); });

  // tab strips (they replace scrolling inside the sheets)
  const bindTabs = (segId, set) => document.querySelectorAll(`#${segId} button`).forEach(b => b.onclick = () => {
    set(b.dataset.t);
    document.querySelectorAll(`#${segId} button`).forEach(x => x.classList.toggle('on', x === b));
    moveInd($(segId));
  });
  bindTabs('statTab', (v) => { statTab = v; statsDirty = true; renderStats(); });
  bindTabs('setTab', (v) => {
    setTab = v;
    document.querySelectorAll('#m-settings [data-p]').forEach(p => { p.hidden = p.dataset.p !== v; });
    moveInd($('themeSeg'));
  });

  // ---------- display name (private: stored only in your own row) ----------
  $('nameEdit').onchange = () => {
    S.profile.name = $('nameEdit').value.trim().slice(0, 24);
    S.profile.asked = true;
    $('statHi').textContent = S.profile.name ? ' · ' + S.profile.name : '';
    save();
  };

  // ---------- name gate + welcome ----------
  const firstName = () => (S.profile.name || '').trim();
  const setHi = () => { $('statHi').textContent = firstName() ? ' · ' + firstName() : ''; };
  const hideGate = () => $('nameGate').classList.remove('show');
  const showGate = () => {
    $('nameGate').classList.add('show');
    $('nameInput').value = savedName;
    setTimeout(() => { try { $('nameInput').focus(); } catch {} }, 420);
  };
  let wTimer = null;
  const WDUR = 4600;
  const welcome = (name) => {
    const w = $('welcome');
    const nm = (name || '').trim();
    $('wName').textContent = nm ? `خوش آمدی ${nm}` : 'خوش آمدی 👋';
    $('wAva').textContent = nm ? nm.charAt(0) : '🍅';
    const today = ((S.history || {})[dayKey()] || {}).pomos || 0;
    const h = new Date().getHours();
    const sal = h < 12 ? 'صبح بخیر' : h < 18 ? 'ظهر بخیر' : 'عصر بخیر';
    $('wMsg').textContent = S.timer.running ? 'تایمرت در حال اجراست ✓ ادامه بده.'
      : today ? `${sal} — امروز ${fa(today)} پومودورو داشتی، رکورد بزن 💪`
      : `${sal} — آماده‌ای؟ یک پومودورو روشن کن.`;
    const ring = w.querySelector('.rfg');
    if (ring) { ring.style.animation = 'none'; void ring.getBoundingClientRect(); ring.style.animation = ''; }
    w.classList.remove('out'); w.classList.add('show');
    clearTimeout(wTimer);
    wTimer = setTimeout(dismissWelcome, WDUR);
  };
  const dismissWelcome = () => {
    const w = $('welcome'); clearTimeout(wTimer);
    w.classList.add('out'); setTimeout(() => w.classList.remove('show', 'out'), 380);
  };
  $('wClose').onclick = dismissWelcome;
  const savedName = firstName();
  $('nameGo').onclick = () => {
    const v = $('nameInput').value.trim().slice(0, 24);
    if (!v) { $('nameInput').focus(); return; }
    S.profile.name = v; S.profile.asked = true;
    save(); hideGate(); setHi(); $('nameEdit').value = v; render(); welcome(v);
  };
  $('nameInput').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('nameGo').click(); } };
  $('nameSkip').onclick = () => { S.profile.asked = true; save(); hideGate(); welcome(firstName()); };

  // settings
  document.querySelectorAll('[data-s]').forEach(i => i.onchange = () => {
    const k = i.dataset.s, v = Math.max(+i.min, Math.min(+i.max, parseInt(i.value) || S.settings[k]));
    S.settings[k] = v;
    if (k === S.timer.mode && !inProgress()) S.timer.remaining = dur(k);
    else if (k === S.timer.mode && !S.timer.running) S.timer.remaining = Math.min(S.timer.remaining, dur(k));
    save(); render();
  });
  // +/− steppers next to every number field
  document.querySelectorAll('.num .st').forEach(btn => btn.onclick = () => {
    const wrap = btn.closest('.num'), inp = wrap.querySelector('input');
    const min = +inp.min, max = +inp.max, cur = parseInt(inp.value);
    const base = isNaN(cur) ? (+btn.dataset.step > 0 ? min - 1 : max + 1) : cur;
    const v = Math.max(min, Math.min(max, base + (+btn.dataset.step)));
    if (v === cur) return;
    inp.value = v;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    wrap.classList.remove('bump'); void wrap.offsetWidth; wrap.classList.add('bump');
  });
  document.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => {
    S.settings[b.dataset.sw] = !S.settings[b.dataset.sw];
    if (b.dataset.sw === 'autoAmbient') { if (S.settings.autoAmbient) Ambient.setPhase(S.timer.mode, S.timer.running); else Ambient.setPhase('work', false); }
    save(); render();
  });
  $('volume').oninput = () => { S.settings.volume = +$('volume').value; save(); renderSettings(); primeAlarmEl(); };
  $('volume').onchange = () => { alarm(true); primeAlarmEl(); };
  $('testSound').onclick = () => {
    const b = $('testSound');
    b.classList.remove('ping'); void b.offsetWidth; b.classList.add('ping');
    alarm(true);
  };
  document.querySelectorAll('#chimeChips button').forEach(b => b.onclick = () => {
    S.settings.chime = b.dataset.c; save(); renderSettings(); alarm(true); primeAlarmEl();
  });
  document.querySelectorAll('#themeSeg button').forEach(b => b.onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    window.revealTheme(() => {
      S.settings.theme = b.dataset.th;
      try { localStorage.setItem('pomo-theme-pref', document.body.classList.contains('dark') ? 'dark' : 'light'); } catch {}
      save(); render();
    }, r.left + r.width / 2, r.top + r.height / 2);
  });
  // stats range
  document.querySelectorAll('#statRange button').forEach(b => b.onclick = () => {
    statRange = +b.dataset.r;
    document.querySelectorAll('#statRange button').forEach(x => x.classList.toggle('on', x === b));
    statsDirty = true; renderStats();
  });
  document.querySelector(`#statRange button[data-r="${statRange}"]`).classList.add('on');
  // simple / advanced stats
  const setStatsMode = (m) => {
    S.settings.statsMode = m;
    document.querySelectorAll('#statMode button').forEach(b => b.classList.toggle('on', b.dataset.sm === m));
    statsDirty = true; renderStats(); save();
  };
  document.querySelectorAll('#statMode button').forEach(b => b.onclick = () => setStatsMode(b.dataset.sm));
  // day-chart tooltips (fixed positioned so they can never widen the sheet)
  const ctip = $('ctip');
  const showTip = (e) => {
    const col = e.target.closest('.col');
    if (!col || !col.dataset.tip) return;
    ctip.textContent = col.dataset.tip;
    ctip.classList.add('show');
    const r = col.getBoundingClientRect(), w = ctip.offsetWidth, h = ctip.offsetHeight;
    ctip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    ctip.style.top = Math.max(8, r.top - h - 8) + 'px';
  };
  const hideTip = () => ctip.classList.remove('show');
  ['chart', 'chart7'].forEach((id) => { const el = $(id); el.addEventListener('pointerover', showTip); el.addEventListener('pointerleave', hideTip); });
  window.addEventListener('resize', () => { moveInd($('themeSeg')); moveInd($('statMode')); moveInd($('statRange')); });
  $('themeQuick').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const next = document.body.classList.contains('dark') ? 'light' : 'dark';
    window.revealTheme(() => {
      S.settings.theme = next;
      try { localStorage.setItem('pomo-theme-pref', next); } catch {}
      save(); render();
    }, r.left + r.width / 2, r.top + r.height / 2);
  };
  // two-step destructive confirm (no browser dialog)
  let armTimer = null;
  $('resetAll').onclick = () => {
    const b = $('resetAll');
    if (b.dataset.label === undefined) b.dataset.label = b.innerHTML;
    if (!armTimer) {
      b.classList.add('armed');
      b.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>مطمئنی؟ برای پاک شدن دوباره بزن';
      armTimer = setTimeout(() => { armTimer = null; b.classList.remove('armed'); b.innerHTML = b.dataset.label; }, 4000);
      return;
    }
    clearTimeout(armTimer); armTimer = null;
    b.classList.remove('armed'); b.innerHTML = b.dataset.label;
    Object.assign(S, JSON.parse(JSON.stringify(defaults))); save(); closeModals(); render();
  };

  // tasks drawer
  $('handle').onclick = () => { S.drawer = !S.drawer; save(); renderTasks(); };

  // ---------- Ambient sound drawer ----------
  const closeNoise = () => $('ndrawer')?.classList.remove('open'); // sound keeps playing — it's ambient
  if ($('nhandle')) {
    const listEl = $('nlist'), pickEl = $('npick'), mixEl = $('nmixwrap'), pickGrid = $('npickGrid');
    const KC = 2 * Math.PI * 40; // knob arc circumference

    // ----- favorites (which sounds are shown as tiles) -----
    const MAX_FAVS = 6;
    const getFavs = () => { try { const v = localStorage.getItem('pomo-noise-favs'); return v == null ? null : JSON.parse(v); } catch { return null; } };
    const setFavs = (a) => localStorage.setItem('pomo-noise-favs', JSON.stringify(Array.isArray(a) ? a.slice(0, MAX_FAVS) : a));
    let editing = false;

    function drawKnob(knob, v) {
      knob.dataset.v = v;
      const arc = knob.querySelector('.karc'); arc.style.strokeDasharray = KC; arc.style.strokeDashoffset = KC * (1 - v / 100);
      knob.querySelector('.kval').textContent = fa(Math.round(v));
    }
    function knobDrag(tile) {
      const knob = tile.querySelector('.knob'), key = tile.dataset.snd;
      const setFrom = (clientY) => {
        const r = knob.getBoundingClientRect();
        const v = Math.max(0, Math.min(100, (r.bottom - clientY) / r.height * 100));
        drawKnob(knob, v); Ambient.setMix(key, Math.round(v));
        if (v > 0 && !Ambient.isPlaying(key)) Ambient.play(key);
        else if (v <= 0 && Ambient.isPlaying(key)) Ambient.stop(key);
        tile.classList.toggle('on', Ambient.isPlaying(key) && v > 0);
      };
      const mv = (e) => setFrom(e.clientY);
      const up = () => { document.removeEventListener('pointermove', mv); };
      knob.addEventListener('pointerdown', (e) => { e.preventDefault(); audio(); setFrom(e.clientY); document.addEventListener('pointermove', mv); });
      document.addEventListener('pointerup', up);
    }
    function buildTile(s) {
      const v = Ambient.getMix(s.key);
      const t = document.createElement('div'); t.className = 'ktile'; t.dataset.snd = s.key;
      t.innerHTML = `<span class="krem" title="حذف">×</span>
        <button class="kicon" type="button" aria-label="پخش/قطع">${ambIcon(s.key)}</button>
        <div class="knob" role="slider" aria-label="بلندی ${s.fa}" tabindex="0"><svg viewBox="0 0 100 100"><circle class="ktrack" cx="50" cy="50" r="40"/><circle class="karc" cx="50" cy="50" r="40"/></svg><span class="kval"></span></div>
        <div class="kname">${s.fa}</div>`;
      const knob = t.querySelector('.knob'); drawKnob(knob, v);
      t.querySelector('.kicon').onclick = () => {
        audio();
        if (Ambient.isPlaying(s.key)) { Ambient.stop(s.key); }
        else { if (Ambient.getMix(s.key) <= 0) { Ambient.setMix(s.key, 60); drawKnob(knob, 60); } Ambient.play(s.key); }
      };
      knob.addEventListener('keydown', (e) => { let d = e.key === 'ArrowUp' ? 5 : e.key === 'ArrowDown' ? -5 : 0; if (d) { e.preventDefault(); const nv = Math.max(0, Math.min(100, (+knob.dataset.v || 0) + d)); drawKnob(knob, nv); Ambient.setMix(s.key, nv); if (nv > 0) Ambient.play(s.key); } });
      knobDrag(t);
      t.querySelector('.krem').onclick = (e) => { e.stopPropagation(); Ambient.stop(s.key); const f = (getFavs() || []).filter(k => k !== s.key); setFavs(f); renderMixer(); };
      return t;
    }
    function renderMixer() {
      const favs = getFavs() || [];
      listEl.innerHTML = '';
      favs.forEach(k => { const s = AMBIENT_SOUNDS.find(x => x.key === k); if (s) listEl.appendChild(buildTile(s)); });
      if (editing) {
        const add = document.createElement('button'); add.className = 'ktile kadd'; add.type = 'button'; add.textContent = '＋'; add.title = 'افزودن صدا';
        add.onclick = () => openPicker('add'); listEl.appendChild(add);
      }
      mixEl.classList.toggle('editing', editing);
      paint();
    }

    // ----- picker (first run + add) -----
    let pickSel = new Set();
    function refreshPicker() {
      const full = pickSel.size >= MAX_FAVS;
      pickGrid.querySelectorAll('.pchip').forEach(b => { const sel = pickSel.has(b.dataset.p); b.classList.toggle('sel', sel); b.classList.toggle('dis', !sel && full); });
      $('npickHint').textContent = `چند صدا انتخاب کن (حداکثر ${fa(MAX_FAVS)} تا) — ${fa(pickSel.size)} انتخاب شده`;
      $('npickDone').disabled = pickSel.size === 0;
    }
    function renderPicker() {
      pickGrid.innerHTML = '';
      AMBIENT_SOUNDS.forEach(s => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'pchip'; b.dataset.p = s.key;
        b.innerHTML = `<span class="pico">${ambIcon(s.key)}</span><span class="pnm">${s.fa}</span>`;
        b.onclick = () => { if (pickSel.has(s.key)) pickSel.delete(s.key); else if (pickSel.size < MAX_FAVS) pickSel.add(s.key); else return; refreshPicker(); };
        pickGrid.appendChild(b);
      });
      refreshPicker();
    }
    function openPicker(mode) {
      pickSel = new Set((getFavs() || []).slice(0, MAX_FAVS));
      $('nFloat').hidden = true;
      pickEl.hidden = false; mixEl.hidden = true; renderPicker();
    }
    function showMix() { pickEl.hidden = true; mixEl.hidden = false; $('nFloat').hidden = false; renderMixer(); }

    // ----- sleep + revert-to-last-mix -----
    const sleepEl = $('nSleep');
    if (sleepEl) {
      const opts = [[0, 'خاموش'], [15, '۱۵'], [30, '۳۰'], [60, '۶۰']];
      sleepEl.innerHTML = `<span class="nsl-lb">تایمر خواب</span><div class="nsl-seg">` + opts.map(o => `<button type="button" data-sleep="${o[0]}">${o[1]}</button>`).join('') + `</div>`
        + `<button class="nrevert" id="noiseRevert" type="button" title="بازگشت به آخرین ترکیب"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button>`;
      const sync = () => sleepEl.querySelectorAll('[data-sleep]').forEach(b => b.classList.toggle('on', +b.dataset.sleep === Ambient.getSleep()));
      sleepEl.querySelectorAll('[data-sleep]').forEach(b => b.onclick = () => { Ambient.setSleep(+b.dataset.sleep); sync(); });
      $('noiseRevert').onclick = () => { audio(); Ambient.playSaved(); paint(); };
      Ambient._syncSleep = sync; sync();
    }
    // ----- master + stop -----
    const mv = $('noiseVol');
    if (mv) {
      const v0 = Ambient.master(); mv.value = v0; mv.style.setProperty('--p', v0);
      if ($('noiseVolVal')) $('noiseVolVal').textContent = fa(v0) + '٪';
      mv.oninput = () => { Ambient.setMaster(+mv.value); mv.style.setProperty('--p', mv.value); if ($('noiseVolVal')) $('noiseVolVal').textContent = fa(+mv.value) + '٪'; };
    }
    if ($('noiseStop')) $('noiseStop').onclick = () => { Ambient.stopAll(); paint(); };

    // ----- paint (sync knob arcs + playing state) -----
    const paint = () => {
      listEl.querySelectorAll('.ktile[data-snd]').forEach(t => {
        const k = t.dataset.snd, knob = t.querySelector('.knob'); if (!knob) return;
        drawKnob(knob, Ambient.getMix(k));
        t.classList.toggle('on', Ambient.isPlaying(k) && Ambient.getMix(k) > 0);
        if (Ambient._syncSleep) Ambient._syncSleep();
      });
    };
    Ambient.onNotify(paint);

    // ----- edit + done buttons -----
    const EDIT_ICON = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M13.5 6.5l3 3"/></svg>';
    const DONE_ICON = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l4 4 10-10"/></svg>';
    const setEditUI = () => { const b = $('noiseEdit'); b.innerHTML = editing ? DONE_ICON : EDIT_ICON; b.title = editing ? 'انجام' : 'ویرایش'; b.classList.toggle('on', editing); $('nsub').textContent = editing ? 'برای کم/زیاد کردن، × یا ＋ را بزن' : 'برای تمرکز عمیق‌تر'; };
    $('noiseEdit').onclick = () => {
      if (!pickEl.hidden) return; // already in picker
      editing = !editing; setEditUI(); renderMixer();
    };
    $('npickDone').onclick = () => { setFavs(Array.from(pickSel)); editing = false; setEditUI(); showMix(); };

    // ----- open/close -----
    $('nhandle').onclick = () => {
      const d = $('ndrawer'); const willOpen = !d.classList.contains('open'); d.classList.toggle('open');
      if (willOpen) {
        audio();
        const favs = getFavs();
        if (favs === null) openPicker('first');
        else if (favs.length === 0) openPicker('add');
        else showMix();
      }
    };
    $('noiseClose').onclick = closeNoise;
  }

  // ---------- Export / Import ----------
  $('exportBtn').onclick = () => {
    const payload = {
      app: 'minimal-pomodoro', version: 3, exportedAt: new Date().toISOString(),
      data: { history: S.history, sessions: S.sessions, tasks: S.tasks, folders: S.folders, settings: S.settings }
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pomodoro-${dayKey()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    flash($('exportBtn'));
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const p = JSON.parse(await file.text());
      const d = p && p.app === 'minimal-pomodoro' ? p.data : null;
      if (!d || typeof d.history !== 'object') throw new Error();
      // history: keep the larger value per day so re-importing never double counts
      S.history = mergeHistory(S.history, d.history);
      // sessions: union, deduped by timestamp
      S.sessions = mergeSessions(S.sessions, d.sessions);
      // tasks: add the ones that don't exist yet
      const ids = new Set(S.tasks.map(t => t.id));
      (d.tasks || []).forEach(t => { if (t && t.id && t.text && !ids.has(t.id)) S.tasks.push(t); });
      S.folders = mergeFolders(S.folders, d.folders);
      if (d.settings) S.settings = { ...S.settings, ...d.settings };
      statsDirty = true;
      save(); render();
      alert('داده‌ها با موفقیت وارد شدند ✓');
    } catch {
      alert('فایل معتبر نیست.');
    }
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (menuEl) { closeMenu(); return; } if ($('ndrawer') && $('ndrawer').classList.contains('open')) { closeNoise(); return; } if (S.drawer && !document.querySelector('.modal.open')) { S.drawer = false; save(); renderTasks(); } return closeModals(); }
    if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement.tagName)) { e.preventDefault(); $('toggle').click(); }
  });
  window.addEventListener('beforeunload', save);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (S.timer.running && remaining() <= 0) complete();
      else {
        if (isIOS && S.timer.running && alarmMode === 'idle') startKeepAlive();
        render();
      }
    }
  });

  // manual "sync now"
  const flash = (b, cls = 'spin', ms = 750) => { b.classList.remove(cls); void b.offsetWidth; b.classList.add(cls); setTimeout(() => b.classList.remove(cls), ms); };
  $('syncNow').onclick = async () => {
    const btn = $('syncNow'), hint = $('syncHint');
    if (!cloud.resync) { hint.textContent = 'همگام‌سازی ابری در دسترس نیست.'; return; }
    btn.disabled = true; flash(btn); hint.textContent = 'در حال همگام‌سازی با سرور…';
    try { await cloud.resync(); lastSyncAt = now(); } catch { hint.textContent = 'اتصال برقرار نشد؛ اینترنت را بررسی کن.'; }
    btn.disabled = false;
    render();
  };

  lastSyncAt = now();
  try { localStorage.removeItem('pomo-score-cache'); } catch {}   // leftover from the removed scoreboard
  setHi();
  $('nameEdit').value = firstName();
  document.querySelectorAll('#m-settings [data-p]').forEach(p => { p.hidden = p.dataset.p !== setTab; });
  render();
  if (initialThemePending) save();   // persist the landing-picked theme into the user's cloud data
  if (!S.profile.asked) showGate(); else if (cloud.fresh) welcome(firstName());
};
