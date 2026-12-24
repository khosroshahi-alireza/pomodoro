// ---------- Theme reveal: cross-fade from the exact point the toggle was pressed ----------
// Uses the View Transitions API where available; otherwise falls back to the CSS color transition.
export function revealTheme(apply: () => void, x?: number, y?: number): void {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof document.startViewTransition !== 'function' || reduce) { apply(); return; }
  if (x == null) {
    const b = document.activeElement && (document.activeElement as HTMLElement).getBoundingClientRect
      ? (document.activeElement as HTMLElement).getBoundingClientRect() : null;
    x = b ? b.left + b.width / 2 : innerWidth / 2;
    y = b ? b.top + b.height / 2 : innerHeight / 2;
  }
  let ran = false;
  const guarded = () => { if (!ran) { ran = true; apply(); } };
  // Suppress all CSS transitions for the duration of the view transition so the new
  // snapshot is the final palette immediately (kills the laggy half-fade).
  const root = document.documentElement;
  root.classList.add('no-tx');
  const vt = document.startViewTransition(guarded);
  vt.ready.then(() => {
    const r = Math.hypot(Math.max(x!, innerWidth - x!), Math.max(y!, innerHeight - y!));
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r + 4}px at ${x}px ${y}px)`] },
      { duration: 430, easing: 'cubic-bezier(.32,.72,.24,1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => { /* ignore */ });
  const cleanup = () => root.classList.remove('no-tx');
  if (vt.finished && vt.finished.then) vt.finished.then(cleanup).catch(cleanup);
  setTimeout(cleanup, 700);
  setTimeout(guarded, 80); // safety: if the transition lifecycle stalls, still apply the change
}

declare global {
  interface Window { revealTheme: typeof revealTheme }
}
window.revealTheme = revealTheme;
