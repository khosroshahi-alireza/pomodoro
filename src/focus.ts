import { S, $, save, hooks, now, taskById } from './state';
import type { Session } from './types';
import { t, num, clockTime } from './i18n';

let focusActive = false;
let pending: Session | null = null;
let mood = '';

export const isFocus = (): boolean => focusActive;

function supportsFullscreen(): boolean {
  return !!document.documentElement.requestFullscreen;
}
const isFullscreen = (): boolean => !!document.fullscreenElement;

async function enterFullscreen(): Promise<boolean> {
  if (!supportsFullscreen() || isFullscreen()) return true;
  try { await document.documentElement.requestFullscreen(); return true; }
  catch { return false; }
}
async function exitFullscreen(): Promise<void> {
  if (isFullscreen()) { try { await document.exitFullscreen(); } catch { /* ignore */ } }
}

/** Turn focus mode on/off. `auto` = triggered by the timer, not an explicit user click. */
export async function setFocus(on: boolean, auto = false): Promise<void> {
  focusActive = on;
  document.body.classList.toggle('focus-mode', on);
  if (on) {
    const ok = await enterFullscreen();
    if (!ok && !auto) flash(t('focus.fullscreenFail'));
  } else {
    await exitFullscreen();
  }
  updateFab();
  hooks.renderSettings();
}

/** Called by the timer whenever a work block starts / stops. */
export function syncFocusToTimer(): void {
  const should = S.timer.running && S.timer.mode === 'work';
  if (should && S.settings.focusFullscreen && !focusActive) void setFocus(true, true);
  if (!should && focusActive) void setFocus(false, true);
  updateFab();
}

/** The distraction quick-add button is available during any running focus block. */
export function updateFab(): void {
  const fab = $('focusFab');
  if (!fab) return;
  const show = S.timer.running && S.timer.mode === 'work';
  fab.classList.toggle('show', !!show);
  const badge = $('focusFabCount');
  const n = (S.distractions || []).length;
  if (badge) badge.textContent = n ? num(n) : '';
}

// ---------- Distraction log ----------
function renderDistractions(): void {
  const list = $('distList');
  if (!list) return;
  const items = S.distractions || [];
  const sum = $('distSum');
  if (sum) sum.textContent = items.length ? t('focus.distractionCount', { n: num(items.length) }) : '';
  if (!items.length) { list.innerHTML = `<div class="muted" style="font-size:13.5px;padding:10px 2px;text-align:center">${t('focus.distractionEmpty')}</div>`; return; }
  list.innerHTML = items
    .slice()
    .reverse()
    .map((d) => `<div class="drow"><span class="dt">${clockTime(d.ts)}</span><span class="dx">${String(d.text).replace(/</g, '&lt;')}</span></div>`)
    .join('');
}

export function openDistraction(): void {
  renderDistractions();
  $('m-distraction')?.classList.add('open');
  const inp = $('distInput') as HTMLInputElement | null;
  if (inp) setTimeout(() => { try { inp.focus(); } catch { /* ignore */ } }, 120);
}
export function closeDistraction(): void { $('m-distraction')?.classList.remove('open'); }

export function addDistraction(text: string): void {
  const v = text.trim().slice(0, 80);
  if (!v) return;
  if (!Array.isArray(S.distractions)) S.distractions = [];
  S.distractions.push({ ts: now(), text: v });
  save();
  renderDistractions();
  updateFab();
}

// ---------- End-of-session note ----------
export function onSessionEnd(session: Session): void {
  pending = session;
  mood = '';
  if (!S.settings.focusAskNote) { finishNote(null); return; }
  const task = taskById(session.task);
  const title = $('noteTask');
  if (title) title.textContent = task ? task.text : t('mode.work');
  const sub = $('noteSub');
  if (sub) sub.textContent = t('focus.note.sub', { min: num(session.min) });
  const dist = $('noteDist');
  if (dist) dist.textContent = (session.dist || 0) ? t('focus.distractionCount', { n: num(session.dist || 0) }) : '';
  const area = $('noteText') as HTMLTextAreaElement | null;
  if (area) area.value = '';
  document.querySelectorAll('#noteMood button').forEach((b) => b.classList.remove('on'));
  $('m-note')?.classList.add('open');
  if (area) setTimeout(() => { try { area.focus(); } catch { /* ignore */ } }, 140);
}

function finishNote(note: string | null): void {
  if (pending) {
    if (note) pending.note = note.slice(0, 300);
    if (mood) pending.note = `${pending.note ? pending.note + ' ' : ''}[${mood}]`;
  }
  S.distractions = [];
  pending = null;
  mood = '';
  $('m-note')?.classList.remove('open');
  save();
  hooks.render();
}

export function saveNote(): void {
  const area = $('noteText') as HTMLTextAreaElement | null;
  finishNote(area && area.value.trim() ? area.value.trim() : null);
}
export function skipNote(): void { finishNote(null); }
export function setMood(m: string): void {
  mood = m;
  document.querySelectorAll<HTMLElement>('#noteMood button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
}

// ---------- transient hint ----------
let flashTimer: ReturnType<typeof setTimeout> | null = null;
function flash(msg: string): void {
  let el = $('focusToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'focusToast';
    el.className = 'focus-toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/** Wire the focus-mode DOM events. Called once from ui init. */
export function initFocus(): void {
  $('focusFab')?.addEventListener('click', openDistraction);
  const add = () => { const inp = $('distInput') as HTMLInputElement | null; if (inp) { addDistraction(inp.value); inp.value = ''; inp.focus(); } };
  $('distAdd')?.addEventListener('click', add);
  const inp = $('distInput') as HTMLInputElement | null;
  inp?.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); add(); } });
  $('distClose')?.addEventListener('click', closeDistraction);
  $('noteSave')?.addEventListener('click', saveNote);
  $('noteSkip')?.addEventListener('click', skipNote);
  document.querySelectorAll('#noteMood button').forEach((b) => (b as HTMLElement).addEventListener('click', () => setMood((b as HTMLElement).dataset.m || '')));

  // keep focus mode in sync with the browser's real fullscreen state (Esc, etc.)
  document.addEventListener('fullscreenchange', () => {
    if (!isFullscreen() && focusActive) { focusActive = false; document.body.classList.remove('focus-mode'); hooks.render(); }
  });
}
