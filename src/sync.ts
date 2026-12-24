import { S, now, setLastSyncAt, markStatsDirty, persistLocal } from './state';
import type { DayStat, Folder, Session, State, Task } from './types';

export const mergeHistory = (a: Record<string, DayStat>, b: Record<string, DayStat>): Record<string, DayStat> => {
  const out: Record<string, DayStat> = { ...(a || {}) };
  for (const [k, h] of Object.entries(b || {})) {
    const cur = out[k] || { pomos: 0, minutes: 0 };
    // never double count the same day across devices
    out[k] = { pomos: Math.max(cur.pomos, h.pomos || 0), minutes: Math.max(cur.minutes, h.minutes || 0) };
  }
  return out;
};

export const mergeSessions = (a: Session[], b: Session[]): Session[] => {
  const m = new Map<string, Session>();
  (a || []).concat(b || []).forEach((s) => { if (s && s.ts) m.set(`${s.ts}|${s.task || ''}`, s); });
  return [...m.values()].sort((x, y) => x.ts - y.ts).slice(-1500);
};

export const mergeTasks = (local: Task[], remote: Task[], tomb: string[]): Task[] => {
  const dead = new Set(tomb || []);
  const r = (remote || []).filter((t) => t && t.id && !dead.has(t.id));
  const rids = new Set(r.map((t) => t.id));
  const fresh = (local || []).filter((t) => t && t.id && !dead.has(t.id) && !rids.has(t.id));
  return r.concat(fresh);
};

export const mergeFolders = (local: Folder[], remote: Folder[]): Folder[] => {
  const m = new Map<string, Folder>();
  (local || []).concat(remote || []).forEach((f) => { if (f && f.id) m.set(f.id, f); });
  return [...m.values()];
};

/**
 * Merge a newer state coming from another device into the local S.
 * Returns true if a full re-render is appropriate (i.e. the user is not mid-edit/drag).
 */
export function applyRemote(r: Partial<State>): boolean {
  const rs = (r.savedAt as number) || 0;
  if (rs <= (S.savedAt || 0) + 500) return false; // what we hold is the same or newer

  const tomb = [...new Set([...(S.tomb || []), ...(r.tomb || [])])].slice(-200);
  S.settings = { ...S.settings, ...(r.settings || {}) };
  S.history = mergeHistory(S.history, r.history || {});
  S.sessions = mergeSessions(S.sessions, r.sessions || []);
  S.tomb = tomb;
  S.tasks = mergeTasks(S.tasks, r.tasks || [], tomb);
  S.folders = mergeFolders(S.folders, r.folders || []);
  S.timer = { ...S.timer, ...(r.timer || {}) };
  if (r.activeTask !== undefined) S.activeTask = r.activeTask;
  if (r.credited) S.credited = r.credited;
  S.savedAt = rs;
  setLastSyncAt(now());
  markStatsDirty();
  if (!S.tasks.find((t) => t.id === S.activeTask)) S.activeTask = null;
  persistLocal();
  return true;
}
