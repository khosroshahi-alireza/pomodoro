import { S } from './state';

// ---------- AudioContext (loud, selectable chimes) ----------
let actx: AudioContext | null = null;
let keepAlive: AudioBufferSourceNode | null = null;

function audio(): AudioContext | null {
  try {
    if (!actx) actx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    // iOS: a silent looping source keeps the AudioContext alive so the alarm can fire later
    if (actx && !keepAlive && actx.state === 'running') {
      const buf = actx.createBuffer(1, 1, actx.sampleRate);
      const src = actx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const g = actx.createGain(); g.gain.value = 0.0001;
      src.connect(g); g.connect(actx.destination); src.start(0);
      keepAlive = src;
    }
  } catch { /* ignore */ }
  return actx;
}

/** unlock audio inside a real user gesture (required on iOS) */
export function unlockAudio(): void {
  audio();
  try {
    const ctx = actx; if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    g.gain.value = 0.0001; o.connect(g); g.connect(ctx.destination);
    o.start(0); o.stop(ctx.currentTime + 0.03);
  } catch { /* ignore */ }
}

// bind the first gesture to unlock audio
['pointerdown', 'keydown', 'touchend'].forEach((ev) =>
  document.addEventListener(ev, function once() { unlockAudio(); document.removeEventListener(ev, once); }, { passive: true }));

function tone(ctx: AudioContext, out: AudioNode, type: OscillatorType, freq: number, t: number, dur: number, peak: number, atk = 0.012): void {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  o.connect(g); g.connect(out);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.start(t); o.stop(t + dur + 0.02);
}

type Chime = { name: string; gap: number; burst: (ctx: AudioContext, out: AudioNode, t: number) => void };
// each chime schedules ONE burst; alarm() repeats it. All are tuned loud.
const CHIMES: Record<string, Chime> = {
  classic: { name: 'classic', gap: 1.1, burst(ctx, out, t) {
    [880, 880, 1320].forEach((f, i) => tone(ctx, out, 'square', f, t + i * 0.18, 0.16, 0.5));
  } },
  bell: { name: 'bell', gap: 1.3, burst(ctx, out, t) {
    [[660, 1], [1760, 0.5], [2640, 0.28]].forEach(([f, a]) => tone(ctx, out, 'sine', f, t, 1.1, 0.6 * a));
    [[880, 1], [2340, 0.5]].forEach(([f, a]) => tone(ctx, out, 'sine', f, t + 0.5, 1.1, 0.55 * a));
  } },
  digital: { name: 'digital', gap: 0.9, burst(ctx, out, t) {
    [1046, 1568, 2093, 1568].forEach((f, i) => tone(ctx, out, 'square', f, t + i * 0.11, 0.1, 0.5));
  } },
  marimba: { name: 'marimba', gap: 1.15, burst(ctx, out, t) {
    [523, 659, 784, 1046].forEach((f, i) => tone(ctx, out, 'triangle', f, t + i * 0.13, 0.5, 0.75, 0.02));
  } },
  siren: { name: 'siren', gap: 1.5, burst(ctx, out, t) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(620, t);
    o.frequency.linearRampToValueAtTime(1180, t + 0.4); o.frequency.linearRampToValueAtTime(620, t + 0.8);
    o.connect(g); g.connect(out);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55, t + 0.05);
    g.gain.setValueAtTime(0.55, t + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.86);
    o.start(t); o.stop(t + 0.9);
  } },
  crystal: { name: 'crystal', gap: 1.25, burst(ctx, out, t) {
    [1046, 1318, 1568, 2093].forEach((f, i) => tone(ctx, out, 'sine', f, t + i * 0.12, 0.62, 0.6, 0.008));
    [2093, 2637].forEach((f, i) => tone(ctx, out, 'sine', f, t + 0.06 + i * 0.12, 0.5, 0.24, 0.008));
  } },
};

export function alarm(force = false): void {
  const vol = S.settings.volume / 100;
  if (!vol) return;
  const ctx = audio(); if (!ctx) return;
  const ch = CHIMES[S.settings.chime] || CHIMES.classic;
  const master = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 6; comp.release.value = 0.18;
  master.gain.value = vol * 1.7;            // boosted, compressor keeps it clean but loud
  master.connect(comp); comp.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.05;
  const reps = force ? 1 : 2;               // real alarm = 2 short bursts
  for (let r = 0; r < reps; r++) ch.burst(ctx, master, t0 + r * ch.gap);
}

export function vibrate(pattern: number | number[] = [400, 200, 400]): void {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* ignore */ }
}

export function notify(title: string, body: string): void {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = { body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'pomo', renotify: true, vibrate: [400, 200, 400] };
    new Notification(title, opts);
  } catch { /* ignore */ }
}

export function requestNotifyPermission(): void {
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch { /* ignore */ }
}

// ---------- repeating "time's up" ring (no blocking overlay) ----------
let ringTimer: ReturnType<typeof setInterval> | null = null;
let ringMax: ReturnType<typeof setTimeout> | null = null;

export function stopRing(): void {
  if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
  if (ringMax) { clearTimeout(ringMax); ringMax = null; }
}

export function ring(title: string, body: string): void {
  alarm();
  notify(title, body);
  vibrate();
  stopRing();
  // two short, spaced-out repeats instead of ~20s of continuous noise
  ringTimer = setInterval(() => { alarm(); vibrate(); }, 4000);
  ringMax = setTimeout(stopRing, 8000);
}
