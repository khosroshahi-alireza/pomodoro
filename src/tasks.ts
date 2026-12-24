import { S, $, save, esc, fa, uid, folderById, hooks, persistLocal } from './state';
import type { Folder, Task } from './types';
import { t, num } from './i18n';

let editing: string | null = null;   // id of task being renamed
let dragging: unknown = null;
let dragJustEnded = false;
let newTaskFolder: string | null = null;   // folder id for the next task added from the input

export const isTasksBusy = (): boolean => editing !== null || dragging !== null;

const reduceMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tombstone = (id: string | null): void => { if (id && !S.tomb.includes(id) && S.tomb.length < 200) S.tomb.push(id); };

const IC = {
  folder: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  folderOff: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 3l18 18" opacity=".55"/></svg>',
  chev: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
  plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  pen: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/></svg>',
  move: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5 12 11l2.5 2.5" opacity=".9"/></svg>',
  target: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>',
};

// ---------- generic popover menu ----------
let menuEl: HTMLElement | null = null;
function onDocDown(e: Event): void {
  const target = e.target as HTMLElement;
  if (menuEl && !menuEl.contains(target) && !target.closest('[data-anchor]')) closeMenu();
}
function closeMenu(): void {
  if (!menuEl) return;
  const m = menuEl; menuEl = null;
  m.classList.remove('show'); setTimeout(() => m.remove(), 170);
  document.removeEventListener('pointerdown', onDocDown, true);
}
function openMenu(anchor: HTMLElement, build: (m: HTMLElement) => void): void {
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

export function updateFolderPick(): void {
  const btn = $('folderPick'), lab = $('folderPickLabel');
  if (!btn) return;
  const f = folderById(newTaskFolder);
  lab.textContent = f ? f.name : t('tasks.noFolder');
  btn.classList.toggle('has', !!f);
}

function folderMenu(anchor: HTMLElement, currentId: string | null, onPick: (id: string | null) => void): void {
  openMenu(anchor, (m) => {
    m.innerHTML = `<div class="mtitle">${t('tasks.pickFolder')}</div>`;
    const row = (id: string | null, label: string, icon: string) => {
      const b = document.createElement('button');
      if (currentId === id) b.className = 'on';
      b.innerHTML = icon + '<span class="mnm">' + esc(label) + '</span>' + (currentId === id ? IC.check : '');
      b.onclick = () => { closeMenu(); onPick(id); };
      m.appendChild(b);
    };
    row(null, t('tasks.noFolder'), IC.folderOff);
    (S.folders || []).forEach((f) => row(f.id, f.name, IC.folder));
    const sep = document.createElement('div'); sep.className = 'sep'; m.appendChild(sep);
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;gap:6px;padding:4px 6px 6px';
    wrap.innerHTML = `<input type="text" maxlength="20" placeholder="${esc(t('tasks.newFolderPh'))}" style="flex:1;min-width:0;border-bottom:1.5px solid var(--line);padding:7px 4px;font:inherit;font-size:13px;background:transparent;color:var(--text);outline:none" />` +
      `<button class="new" title="${esc(t('tasks.create'))}" style="width:36px;border-radius:9px;background:var(--accent);color:#fff;border:0;cursor:pointer;font-size:19px;line-height:1">+</button>`;
    const inp = wrap.querySelector('input') as HTMLInputElement, btn = wrap.querySelector('button') as HTMLButtonElement;
    const create = () => {
      const name = inp.value.trim().slice(0, 20);
      if (!name) { inp.focus(); return; }
      const f: Folder = { id: uid(), name, collapsed: false };
      S.folders.push(f); save();
      closeMenu(); onPick(f.id);
    };
    btn.onclick = create;
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); create(); } };
    inp.onclick = (e) => e.stopPropagation();
    m.appendChild(wrap);
    setTimeout(() => { try { inp.focus(); } catch { /* ignore */ } }, 130);
  });
}

// ---------- estimate popover (optional pomodoro count per task) ----------
function estMenu(anchor: HTMLElement, task: Task): void {
  openMenu(anchor, (m) => {
    m.innerHTML = `<div class="mtitle">${t('tasks.estTitle')}</div>`;
    const body = document.createElement('div');
    body.style.cssText = 'padding:6px 10px 10px';
    const cur = task.est || 0;
    body.innerHTML =
      `<div style="display:flex;align-items:center;justify-content:center;gap:12px;margin:6px 0 10px">` +
      `<button class="st" data-d="-1" style="width:34px;height:34px;border-radius:10px;border:1px solid var(--line);background:var(--bg0);cursor:pointer;font-size:20px;line-height:1">−</button>` +
      `<b class="ev" style="font-size:22px;min-width:34px;text-align:center">${cur ? num(cur) : '—'}</b>` +
      `<button class="st" data-d="1" style="width:34px;height:34px;border-radius:10px;border:1px solid var(--line);background:var(--bg0);cursor:pointer;font-size:20px;line-height:1">+</button>` +
      `</div>` +
      `<div class="muted" style="font-size:11.5px;text-align:center;line-height:1.7">${t('tasks.estHint')}</div>` +
      `<div style="display:flex;gap:8px;margin-top:10px"><button class="clr" style="flex:1">${t('tasks.noFolder')}</button><button class="ok" style="flex:1">${t('tasks.create')}</button></div>`;
    let val = cur;
    const ev = body.querySelector('.ev') as HTMLElement;
    body.querySelectorAll<HTMLButtonElement>('.st').forEach((b) => (b.onclick = () => {
      val = Math.max(0, Math.min(50, val + (+(b.dataset.d || 0))));
      ev.textContent = val ? num(val) : '—';
    }));
    const clr = body.querySelector('.clr') as HTMLButtonElement, ok = body.querySelector('.ok') as HTMLButtonElement;
    ok.style.cssText = 'border:0;border-radius:10px;background:var(--accent);color:#fff;cursor:pointer;font:inherit;font-size:13px;padding:9px;font-weight:700';
    clr.style.cssText = 'border:1px solid var(--line);border-radius:10px;background:var(--bg0);color:var(--muted);cursor:pointer;font:inherit;font-size:13px;padding:9px;font-weight:700';
    clr.onclick = () => { closeMenu(); task.est = 0; save(); hooks.renderTasks(); };
    ok.onclick = () => { closeMenu(); task.est = val; save(); hooks.renderTasks(); };
    m.appendChild(body);
  });
}

// ---------- rendering ----------
export function renderTasks(): void {
  $('drawer').classList.toggle('open', !!S.drawer);
  const left = S.tasks.filter((x) => !x.done).length;
  $('taskCount').textContent = left ? fa(left) : '';
  const ul = $('taskList');
  ul.innerHTML = '';
  if (!S.tasks.length && !(S.folders || []).length) { ul.innerHTML = `<li class="empty muted">${t('tasks.empty')}</li>`; return; }
  const loose = S.tasks.filter((x) => !x.folder || !folderById(x.folder));
  loose.forEach((x) => ul.appendChild(taskNode(x, null)));
  (S.folders || []).forEach((f) => {
    const kids = S.tasks.filter((x) => x.folder === f.id);
    ul.appendChild(folderNode(f, kids));
    if (!f.collapsed) kids.forEach((x) => ul.appendChild(taskNode(x, f.id)));
  });
  updateFolderPick();
}

function folderNode(f: Folder, kids: Task[]): HTMLElement {
  const li = document.createElement('li');
  const done = kids.filter((k) => k.done).length;
  li.className = 'folder' + (f.collapsed ? ' collapsed' : '');
  li.dataset.fid = f.id;
  li.innerHTML = `<span class="grip fgrip" tabindex="0" role="button" title="${esc(t('tasks.move'))}"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg></span>
    <span class="fc">${IC.folder}</span>
    <span class="fname"><span class="chev">${IC.chev}</span><span class="nm"></span><span class="fcount${done === kids.length && kids.length ? ' alldone' : ''}">${fa(done)}/${fa(kids.length)}</span></span>
    <button class="fbtn add" title="${esc(t('tasks.addTaskToFolder'))}">${IC.plus}</button>
    <button class="fbtn ren" title="${esc(t('tasks.renameFolder'))}">${IC.pen}</button>
    <button class="fbtn rm" title="${esc(t('tasks.deleteFolder'))}">${IC.trash}</button>`;
  li.querySelector('.nm')!.textContent = f.name;
  (li.querySelector('.fname') as HTMLElement).onclick = () => { f.collapsed = !f.collapsed; save(); renderTasks(); };
  const fgrip = li.querySelector('.fgrip') as HTMLElement;
  fgrip.onclick = (e) => e.stopPropagation();
  fgrip.onpointerdown = (e) => {
    const unit = [li, ...kids.map((k) => li.parentElement!.querySelector(`li.task[data-id="${k.id}"]`)).filter(Boolean)] as Element[];
    startDrag(e as PointerEvent, li, unit, true);
  };
  (li.querySelector('.add') as HTMLElement).onclick = () => {
    newTaskFolder = f.id; f.collapsed = false; save(); updateFolderPick(); renderTasks();
    ($('taskInput') as HTMLInputElement).focus();
  };
  (li.querySelector('.ren') as HTMLElement).onclick = () => {
    const nm = li.querySelector('.nm')!;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.value = f.name; inp.maxLength = 20;
    inp.style.cssText = 'flex:1;min-width:0;font:inherit;font-weight:700;font-size:14.5px;color:var(--text);background:var(--bg0);border:1.5px solid var(--accent);border-radius:8px;padding:4px 8px;outline:none';
    nm.replaceWith(inp); inp.focus(); inp.select();
    const commit = () => { const v = inp.value.trim().slice(0, 20); if (v) f.name = v; save(); renderTasks(); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.stopPropagation(); renderTasks(); } };
    inp.onblur = commit;
    inp.onclick = (e) => e.stopPropagation();
  };
  const rmBtn = li.querySelector('.rm') as HTMLButtonElement;
  rmBtn.onclick = (e) => {
    e.stopPropagation();
    if (rmBtn.classList.contains('confirm')) {
      kids.forEach((k) => tombstone(k.id));
      S.tasks = S.tasks.filter((x) => x.folder !== f.id);
      S.folders = S.folders.filter((x) => x.id !== f.id);
      if (newTaskFolder === f.id) newTaskFolder = null;
      if (S.activeTask && !S.tasks.find((x) => x.id === S.activeTask)) S.activeTask = null;
      save(); hooks.render();
    } else {
      rmBtn.classList.add('confirm'); rmBtn.textContent = t('tasks.deleteQ');
      clearTimeout((rmBtn as unknown as { _t?: ReturnType<typeof setTimeout> })._t);
      (rmBtn as unknown as { _t: ReturnType<typeof setTimeout> })._t = setTimeout(() => { rmBtn.classList.remove('confirm'); rmBtn.innerHTML = IC.trash; }, 3500);
    }
  };
  return li;
}

function taskNode(x: Task, folderId: string | null): HTMLElement {
  const ul = $('taskList');
  const li = document.createElement('li');
  li.className = 'task' + (folderId ? ' in-folder' : '') + (x.done ? ' done' : '') + (x.id === S.activeTask ? ' active' : '');
  if (editing === x.id) {
    li.innerHTML = `<input type="text" class="t-edit" />`;
    const inp = li.querySelector('input') as HTMLInputElement;
    inp.value = x.text;
    const commit = (ok: boolean) => {
      if (editing !== x.id) return;
      const v = inp.value.trim();
      if (ok && v) x.text = v;
      editing = null; save(); hooks.render();
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') commit(true); if (e.key === 'Escape') { e.stopPropagation(); commit(false); } };
    inp.onblur = () => commit(true);
    inp.onclick = (e) => e.stopPropagation();
    setTimeout(() => { inp.focus(); inp.select(); });
    return li;
  }
  li.dataset.id = x.id;
  li.dataset.folder = x.folder || '';
  // progress pill: "done/est 🍅" when estimated, else just the count
  const est = x.est || 0;
  const pill = est > 0
    ? `<button class="pomo-pill${x.pomos >= est ? ' met' : ''}" title="${esc(t('tasks.estTitle'))}"><span class="pv">${fa(x.pomos)}/${fa(est)}</span></button>`
    : (x.pomos ? `<button class="pomo-pill plain" title="${esc(t('tasks.est'))}">${fa(x.pomos)} 🍅</button>` : `<button class="pomo-pill add" title="${esc(t('tasks.estTitle'))}">+ 🍅</button>`);
  li.innerHTML = `<span class="grip" tabindex="0" role="button" title="${esc(t('tasks.moveKeys'))}"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg></span><span class="chk">${x.done ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4"><path d="M5 12l5 5 9-10"/></svg>' : ''}</span>
    <span class="t"></span>${pill}
    <button class="icon del mv" title="${esc(t('tasks.moveToFolder'))}">${IC.move}</button>
    <button class="icon del edit" title="${esc(t('tasks.edit'))}">${IC.pen}</button>
    <button class="icon del rm" title="${esc(t('tasks.delete'))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
  (li.querySelector('.t') as HTMLElement).textContent = x.text;
  (li.querySelector('.chk') as HTMLElement).onclick = (e) => { e.stopPropagation(); x.done = !x.done; if (x.done && S.activeTask === x.id) S.activeTask = null; save(); hooks.render(); };
  (li.querySelector('.pomo-pill') as HTMLElement).onclick = (e) => { e.stopPropagation(); estMenu(e.currentTarget as HTMLElement, x); };
  const grip = li.querySelector('.grip') as HTMLElement;
  grip.onclick = (e) => e.stopPropagation();
  grip.onpointerdown = (e) => startDrag(e, li, [li], false);
  grip.onkeydown = (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault(); e.stopPropagation();
    const from = S.tasks.findIndex((y) => y.id === x.id);
    const to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (from < 0 || to < 0 || to >= S.tasks.length) return;
    S.tasks.splice(to, 0, S.tasks.splice(from, 1)[0]);
    save(); renderTasks();
    const g = ul.querySelector(`li[data-id="${x.id}"] .grip`) as HTMLElement | null;
    if (g) g.focus();
  };
  (li.querySelector('.mv') as HTMLElement).onclick = (e) => {
    e.stopPropagation();
    folderMenu(e.currentTarget as HTMLElement, x.folder || null, (id) => {
      x.folder = id || null;
      if (id && folderById(id)) (folderById(id) as Folder).collapsed = false;
      save(); hooks.render();
    });
  };
  (li.querySelector('.rm') as HTMLElement).onclick = (e) => {
    e.stopPropagation();
    tombstone(x.id);
    S.tasks = S.tasks.filter((y) => y.id !== x.id);
    if (S.activeTask === x.id) S.activeTask = null;
    save(); hooks.render();
  };
  (li.querySelector('.edit') as HTMLElement).onclick = (e) => { e.stopPropagation(); editing = x.id; renderTasks(); };
  li.ondblclick = (e) => { e.preventDefault(); editing = x.id; renderTasks(); };
  li.onclick = () => {
    if (dragJustEnded) return;
    if (x.done) return;
    S.activeTask = S.activeTask === x.id ? null : x.id;
    save(); hooks.render();
  };
  return li;
}

// ---------- Drag: floating ghost + FLIP shuffling + edge auto-scroll ----------
function startDrag(ev: PointerEvent, primary: Element, unitIn: Element[], isFolder: boolean): void {
  if (dragging || ev.button > 0) return;
  ev.preventDefault(); ev.stopPropagation();
  const ul = $('taskList');
  const unit = unitIn.filter(Boolean);
  const rect = primary.getBoundingClientRect();
  const grabX = ev.clientX - rect.left, grabY = ev.clientY - rect.top;
  const unitSet = new Set(unit);
  const primaryEl = primary as HTMLElement;

  const ghost = primaryEl.cloneNode(true) as HTMLElement;
  ghost.className = primaryEl.className + (isFolder ? ' folder-ghost' : ' task-ghost');
  ghost.removeAttribute('data-id'); ghost.removeAttribute('data-fid');
  ghost.style.cssText += `;width:${rect.width}px;height:${rect.height}px;left:${rect.left}px;top:${rect.top}px;`;
  document.body.appendChild(ghost);
  primaryEl.classList.add('lifted');
  unit.forEach((n) => { if (n !== primary) n.classList.add('unit-hide'); });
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
    const m = new Map<Element, number>();
    [...ul.children].forEach((n) => { if (!unitSet.has(n)) m.set(n, n.getBoundingClientRect().top); });
    return m;
  };
  const playFlip = (m: Map<Element, number>) => {
    if (reduceMotion()) return;
    [...ul.children].forEach((n) => {
      if (unitSet.has(n)) return;
      const prev = m.get(n);
      if (prev === undefined) return;
      const d = prev - n.getBoundingClientRect().top;
      if (Math.abs(d) < 1) return;
      const el = n as HTMLElement;
      el.classList.remove('flip');
      el.style.transition = 'none';
      el.style.transform = `translateY(${d}px)`;
      void el.offsetHeight;
      el.style.transition = '';
      el.classList.add('flip');
      el.style.transform = '';
      clearTimeout((el as unknown as { _ft?: ReturnType<typeof setTimeout> })._ft);
      (el as unknown as { _ft: ReturnType<typeof setTimeout> })._ft = setTimeout(() => el.classList.remove('flip'), 320);
    });
  };
  const nextNonUnit = () => { let s = unit[unit.length - 1].nextElementSibling; while (s && unitSet.has(s)) s = s.nextElementSibling; return s; };
  const reorder = () => {
    const others = [...ul.children].filter((n) => !unitSet.has(n));
    let after: Element | null = null;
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
  const onMove = (e: PointerEvent) => {
    px = e.clientX; py = e.clientY;
    vy = vy * 0.65 + (e.clientY - lastY) * 0.35;
    lastY = e.clientY;
    tilt = Math.max(-3.2, Math.min(3.2, vy * 0.3));
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); });
    reorder(); autoScroll();
  };
  // rebuild S.folders order + S.tasks order + each task's folder from the visual rows
  const commitOrder = () => {
    const folders: Folder[] = [], tasks: Task[] = [];
    let cur: string | null = null;
    [...ul.children].forEach((row) => {
      if (row.classList.contains('folder')) {
        cur = (row as HTMLElement).dataset.fid || null;
        const f = (S.folders || []).find((xx) => xx.id === cur);
        if (f) folders.push(f);
      } else if (row.classList.contains('task') && (row as HTMLElement).dataset.id) {
        const tk = S.tasks.find((xx) => xx.id === (row as HTMLElement).dataset.id);
        if (tk) { tk.folder = (cur && folderById(cur)) ? cur : null; tasks.push(tk); }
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
    const target = primaryEl.getBoundingClientRect();
    ghost.classList.add('go');
    ghost.style.transform =
      `translate3d(${target.left - rect.left}px, ${target.top - rect.top}px, 0) scale(1) rotate(0deg)`;
    unit.forEach((n) => { const el = n as HTMLElement; el.classList.remove('lifted', 'unit-hide'); el.classList.add('settle'); setTimeout(() => el.classList.remove('settle'), 320); });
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
    unit.forEach((n) => n.classList.remove('lifted', 'unit-hide'));
    ul.classList.remove('sorting');
    dragging = null;
    renderTasks();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', cancel);
}

// ---------- form + actions (bound once from ui) ----------
export function setNewTaskFolder(id: string | null): void { newTaskFolder = id; }
export function getNewTaskFolder(): string | null { return newTaskFolder; }

export function addTask(text: string): void {
  const v = text.trim(); if (!v) return;
  const fid = folderById(newTaskFolder) ? newTaskFolder : null;
  const x: Task = { id: uid(), text: v, done: false, pomos: 0, folder: fid };
  S.tasks.push(x); if (!S.activeTask) S.activeTask = x.id;
  if (fid) (folderById(fid) as Folder).collapsed = false;
  persistLocal(); save(); hooks.render();
}

export function clearDone(): void {
  S.tasks.filter((x) => x.done).forEach((x) => tombstone(x.id));
  S.tasks = S.tasks.filter((x) => !x.done);
  if (S.activeTask && !S.tasks.find((x) => x.id === S.activeTask)) S.activeTask = null;
  save(); hooks.render();
}

export function openFolderMenuFor(anchor: HTMLElement, currentId: string | null, onPick: (id: string | null) => void): void {
  folderMenu(anchor, currentId, onPick);
}
