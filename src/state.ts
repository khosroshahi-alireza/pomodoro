import type { Cloud, Mode, Session, State, Task } from './types';
import { num, detectLang } from './i18n';

// ---------- Cloud handle (set at boot by auth) ----------
let cloud: Cloud | null = null;
export function setCloud(c: Cloud): void { cloud = c; }
export function getCloud(): Cloud | null { return cloud; }

/** All timer math goes through now(): the server-corrected clock, so a session started on the
 *  phone shows the exact same remaining time on the laptop. */
export const now = (): number => (cloud && typeof cloud.now === 'function' ? cloud.now() : Date.now());

// ---------- Defaults ----------
export const defaults = (): State => ({
  settings: {
    work: 25, short: 5, long: 15, interval: 4, autoStart: false, volume: 80,
    chime: 'classic', bgChange: false, theme: 'system', dailyGoal: 8, statsMode: 'simple',
    lang: 'fa', focusFullscreen: false, focusAskNote: true,
  },
  // the active (running or paused) session — endAt is a server-clock instant shared by all devices
  timer: { mode: 'work', running: false, endAt: null, remaining: 25 * 60, span: 25 * 60, cycle: 0, sid: null },
  view: 'work',
  drawer: false,
  tasks: [],
  folders: [],
  activeTask: null,
  history: {},
  sessions: [],
  credited: null,
  tomb: [],
  profile: { name: '', asked: false },
  distractions: [],
});

// ---------- The single shared state object ----------
export let S: State = defaults();

/** Replace the whole state (used by reset + boot hydration). */
export function replaceState(next: State): void { S = next; }
export function getState(): State { return S; }

// ---------- Storage (per-user localStorage cache + cloud sync) ----------
let KEY = 'minimal-pomodoro-v1';
const mem: Record<string, State> = {};

export function initStore(uid: string, initial: (State & { savedAt?: number }) | null): void {
  KEY = 'minimal-pomodoro-v1:' + uid;
  const d = defaults();
  let local: (State & { savedAt?: number }) | null = null;
  try { local = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { local = mem[KEY] || null; }
  const saved: (State & { savedAt?: number }) | null =
    local && initial ? ((local.savedAt || 0) > (initial.savedAt || 0) ? local : initial) : (initial || local);

  S = {
    ...d,
    ...(saved || {}),
    settings: { ...d.settings, ...((saved && saved.settings) || {}) },
    timer: { ...d.timer, ...((saved && saved.timer) || {}) },
    profile: { ...d.profile, ...((saved && saved.profile) || {}) },
    tasks: Array.isArray(saved?.tasks) ? saved!.tasks : [],
    sessions: Array.isArray(saved?.sessions) ? saved!.sessions : [],
    folders: Array.isArray(saved?.folders) ? saved!.folders : [],
    history: saved?.history && typeof saved.history === 'object' ? saved.history : {},
    tomb: Array.isArray(saved?.tomb) ? saved!.tomb : [],
    distractions: Array.isArray(saved?.distractions) ? saved!.distractions : [],
    savedAt: saved?.savedAt || 0,
  };
  // migrate from older versions
  if (saved && saved.settings && (saved.settings as unknown as Record<string, unknown>).sound === false && S.settings.volume === undefined) S.settings.volume = 0;
  delete (S.settings as unknown as Record<string, unknown>).sound;
  delete (S as unknown as Record<string, unknown>).tab;
  if (!saved || !saved.view) S.view = S.timer.mode;
  if (!S.timer.span) S.timer.span = S.settings[S.timer.mode] * 60;
  // brand-new users (no explicit language yet) follow the browser
  const hadLang = !!(saved && saved.settings && saved.settings.lang);
  if (!hadLang) S.settings.lang = detectLang();
  // a theme picked on the landing page carries into the user's data
  try { const pre = localStorage.getItem('pomo-theme-pref'); if (pre) S.settings.theme = pre as State['settings']['theme']; } catch { /* ignore */ }
}

export function persistLocal(): void {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { mem[KEY] = S; }
}

export const save = (): void => { S.savedAt = now(); markStatsDirty(); persistLocal(); cloud?.save(S); };

// ---------- Stats freshness (recomputed lazily when the stats modal opens) ----------
let _statsDirty = true;
export const markStatsDirty = (): void => { _statsDirty = true; };
export const consumeStatsDirty = (): boolean => { const v = _statsDirty; _statsDirty = false; return v; };

// ---------- Last successful sync instant ----------
let _lastSyncAt = 0;
export const setLastSyncAt = (t: number): void => { _lastSyncAt = t; };
export const getLastSyncAt = (): number => _lastSyncAt;

// ---------- Small helpers ----------
export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export const pad = (n: number): string => String(n).padStart(2, '0');
/** Localized clock string (mm:ss). */
export const fmt = (s: number): string => num(`${pad(Math.floor(s / 60))}:${pad(s % 60)}`);
/** Localized plain number. */
export const fa = (v: string | number): string => num(v);

export const dayKey = (d?: number | Date): string => {
  const x = d == null ? new Date(now()) : (d instanceof Date ? d : new Date(d));
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
};

export const dur = (m: Mode): number => S.settings[m] * 60;
export const uid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export const remaining = (): number =>
  S.timer.running ? Math.max(0, Math.round(((S.timer.endAt as number) - now()) / 1000)) : S.timer.remaining;
/** true if the active session has been started (running or paused mid-way) */
export const inProgress = (): boolean => S.timer.running || S.timer.remaining < dur(S.timer.mode);
export const onActive = (): boolean => S.view === S.timer.mode;

export const taskById = (id: string | null): Task | undefined => S.tasks.find((x) => x.id === id);
export const folderById = (id: string | null): State['folders'][number] | null =>
  (S.folders || []).find((f) => f.id === id) || null;

/** Slide the segmented-control indicator onto its active button. */
export const moveInd = (seg: HTMLElement | null): void => {
  if (!seg) return;
  const ind = seg.querySelector('.ind');
  const on = seg.querySelector('button.on') as HTMLElement | null;
  if (!ind || !on || !on.offsetWidth) return;
  (ind as HTMLElement).style.width = on.offsetWidth + 'px';
  (ind as HTMLElement).style.transform = `translateX(${on.offsetLeft}px)`;
};

// ---------- Cross-module hooks (assigned by the modules that own each function) ----------
// This decouples the tightly-coupled render cycle without circular imports.
export const hooks: {
  render: () => void;
  renderTime: () => void;
  renderTasks: () => void;
  renderStats: () => void;
  renderSettings: () => void;
  closeModals: () => void;
  onLangChange: () => void;
  isBusy: () => boolean;
  start: () => void;
  onSessionEnd: (session: Session) => void;
} = {
  render: () => {},
  renderTime: () => {},
  renderTasks: () => {},
  renderStats: () => {},
  renderSettings: () => {},
  closeModals: () => {},
  onLangChange: () => {},
  isBusy: () => false,
  start: () => {},
  onSessionEnd: () => {},
};
