import {
  S, now, dur, dayKey, save, remaining, hooks, markStatsDirty,
} from './state';
import type { Mode, Session } from './types';
import { t } from './i18n';
import { alarm, notify, ring, stopRing, vibrate, requestNotifyPermission } from './sound';

export function resetTimer(m: Mode): void {
  S.timer.mode = m;
  S.timer.running = false;
  S.timer.endAt = null;
  S.timer.span = dur(m);
  S.timer.remaining = dur(m);
}

export function start(): void {
  stopRing();
  if (S.timer.remaining <= 0) S.timer.remaining = dur(S.timer.mode);
  // absolute instant on the shared server clock — every device derives the same countdown
  S.timer.endAt = now() + S.timer.remaining * 1000;
  S.timer.span = S.timer.remaining;
  S.timer.running = true;
  S.timer.sid = `${S.timer.mode}-${S.timer.endAt}-${Math.random().toString(36).slice(2, 7)}`;
  requestNotifyPermission();
  save();
  hooks.render();
}

export function pause(): void {
  stopRing();
  S.timer.remaining = remaining();
  S.timer.running = false;
  S.timer.endAt = null;
  save();
  hooks.render();
}

export function nextMode(m: Mode): Mode {
  if (m === 'work') { S.timer.cycle++; return S.timer.cycle % S.settings.interval === 0 ? 'long' : 'short'; }
  if (m === 'long') S.timer.cycle = 0;
  return 'work';
}

export function complete(silent = false): void {
  const m = S.timer.mode;
  // sessions created before this version have no id — mint one so it still counts exactly once
  const sid = S.timer.sid || (S.timer.sid = `${m}-${Math.round(now() / 1000)}-legacy`);
  // credit the finished block once, no matter how many devices notice it ending
  const fresh = m === 'work' && sid && S.credited !== sid;
  let session: Session | null = null;
  if (fresh) {
    S.credited = sid;
    const k = dayKey();
    const mins = Math.max(1, Math.round((S.timer.span || dur(m)) / 60));
    const h = S.history[k] || { pomos: 0, minutes: 0 };
    h.pomos++; h.minutes += mins;
    S.history[k] = h;
    const task = S.tasks.find((x) => x.id === S.activeTask);
    if (task) task.pomos = (task.pomos || 0) + 1;
    session = { ts: now(), min: mins, task: task ? task.id : null, text: task ? task.text : null, dist: (S.distractions || []).length };
    S.sessions.push(session);
    if (S.sessions.length > 1500) S.sessions = S.sessions.slice(-1500);
    markStatsDirty();
  }
  const next = nextMode(m);
  if (!silent) {
    const title = m === 'work' ? t('ring.workTitle') : t('ring.breakTitle');
    const body = m === 'work' ? t('ring.workBody') : t('ring.breakBody');
    ring(title, body);
  }
  resetTimer(next);
  S.view = next;

  if (m === 'work' && session) {
    // let the focus module capture a note / clear distractions for the block that just ended
    hooks.onSessionEnd(session);
  } else {
    S.distractions = [];
  }

  save();
  hooks.render();
  if (!silent && S.settings.autoStart) start();
}

/** Resume after reopen: if a session finished while the app was closed, credit it. */
export function hydrateTimer(): void {
  if (S.timer.running && (S.timer.endAt as number) <= now()) complete(true);
}

/** The 250ms tick: complete on zero, otherwise just repaint the countdown. */
export function startTick(): void {
  setInterval(() => {
    if (!S.timer.running) return;
    if (remaining() <= 0) complete(); else hooks.renderTime();
  }, 250);
}

// re-export so callers can trigger a one-off test burst / permission without importing sound directly
export { alarm, notify, vibrate };
