import { $ } from './state';
import { num, applyI18n } from './i18n';
import { revealTheme } from './theme';

/** Static landing text is filled from the dictionary; call once at boot. */
export function applyLandingI18n(): void {
  applyI18n(document.getElementById('landing') || document);
  applyI18n(document.getElementById('auth') || document);
}

/** Landing page behaviour: theme preview, feature switcher, scroll reveal, card tilt. */
export function initLanding(): void {
  // ----- theme preview before logging in (remembered for the landing + auth screens) -----
  const isDark = () => document.body.classList.contains('dark');
  const paintThemeIcon = () => {
    const sun = document.querySelector('#landTheme .th-sun'), moon = document.querySelector('#landTheme .th-moon');
    if (sun) (sun as HTMLElement).style.display = isDark() ? '' : 'none';
    if (moon) (moon as HTMLElement).style.display = isDark() ? 'none' : '';
  };
  let themePref: string | null = null;
  try { themePref = localStorage.getItem('pomo-theme-pref'); } catch { /* ignore */ }
  if (themePref === 'dark' || (!themePref && matchMedia('(prefers-color-scheme: dark)').matches)) document.body.classList.add('dark');
  paintThemeIcon();
  const landTheme = $('landTheme');
  if (landTheme) landTheme.onclick = (e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const apply = () => {
      const next = isDark() ? 'light' : 'dark';
      document.body.classList.toggle('dark', next === 'dark');
      try { localStorage.setItem('pomo-theme-pref', next); } catch { /* ignore */ }
      paintThemeIcon();
    };
    revealTheme(apply, r.left + r.width / 2, r.top + r.height / 2);
  };

  // ----- landing: feature preview switcher (auto-rotating, pauses on hover) -----
  const pvTabs = $('pvTabs');
  if (pvTabs) {
    const btns = [...pvTabs.querySelectorAll('button')];
    const scr = [...document.querySelectorAll('#landing .scr')];
    const ind = pvTabs.querySelector('.pv-ind') as HTMLElement, prog = pvTabs.querySelector('.pv-prog') as HTMLElement;
    const heat = document.querySelector('#landing .miniheat');
    if (heat) heat.innerHTML = Array.from({ length: 28 }, (_, i) => `<s data-l="${[0, 1, 2, 3, 1, 0, 2, 3, 2, 1][i % 10]}"></s>`).join('');
    let vi = 0, vt: ReturnType<typeof setTimeout> | null = null, paused = false;
    const movePv = () => {
      const on = btns[vi];
      if (!on || !on.offsetWidth) return;
      ind.style.width = on.offsetWidth + 'px';
      ind.style.transform = `translateX(${on.offsetLeft}px)`;
    };
    const show = (i: number) => {
      vi = (i + btns.length) % btns.length;
      btns.forEach((b, j) => b.classList.toggle('on', j === vi));
      scr.forEach((s, j) => s.classList.toggle('on', j === vi));
      movePv();
      if (vt) clearTimeout(vt);
      prog.classList.remove('go'); void prog.offsetWidth;
      if (!paused) { prog.classList.add('go'); vt = setTimeout(() => show(vi + 1), 4800); }
    };
    const shot = document.querySelector('#landing .shot');
    if (shot) {
      shot.addEventListener('mouseenter', () => { paused = true; if (vt) clearTimeout(vt); prog.classList.remove('go'); });
      shot.addEventListener('mouseleave', () => { paused = false; show(vi); });
    }
    btns.forEach((b, j) => (b as HTMLElement).onclick = () => show(j));
    const start = () => show(vi);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(start); else setTimeout(start, 80);
    window.addEventListener('resize', movePv);
  }

  // ----- landing motion: scroll progress + sticky nav + reveal-on-scroll + counters -----
  const landing = $('landing');
  const spBar = $('spBar');
  const nav = document.querySelector('#landing nav');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (landing && !reduce) landing.classList.add('js-reveal');
  let ticking = false;
  const runCount = (el: HTMLElement) => {
    const target = +el.dataset.count!; if (!isFinite(target)) return;
    const dur = 1200, t0 = performance.now();
    const step = (tt: number) => { const p = Math.min(1, (tt - t0) / dur); const e = 1 - Math.pow(1 - p, 3); el.textContent = num(Math.round(target * e)); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  const revs = [...document.querySelectorAll<HTMLElement>('#landing [data-reveal]')];
  const revealCheck = () => {
    const vh = (landing?.clientHeight || innerHeight);
    revs.forEach((el) => {
      if ((el as HTMLElement & { _in?: boolean })._in) return;
      const r = el.getBoundingClientRect();
      if (r.top < vh * 0.92 && r.bottom > -20) {
        (el as HTMLElement & { _in?: boolean })._in = true; el.classList.add('in');
        el.querySelectorAll<HTMLElement>('[data-count]').forEach(runCount);
      }
    });
  };
  const onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const st = landing ? landing.scrollTop : 0, max = landing ? landing.scrollHeight - landing.clientHeight : 0;
      if (spBar) spBar.style.width = (max > 0 ? (st / max) * 100 : 0) + '%';
      if (nav) nav.classList.toggle('scrolled', st > 24);
      if (reduce) { revs.forEach((el) => { if (!(el as HTMLElement & { _in?: boolean })._in) { (el as HTMLElement & { _in?: boolean })._in = true; el.classList.add('in'); el.querySelectorAll<HTMLElement>('[data-count]').forEach((c) => { c.textContent = num(+c.dataset.count!); }); } }); }
      else revealCheck();
    });
  };
  landing?.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();
  setTimeout(() => { revs.forEach((el) => { if (!(el as HTMLElement & { _in?: boolean })._in) { (el as HTMLElement & { _in?: boolean })._in = true; el.classList.add('in'); el.querySelectorAll<HTMLElement>('[data-count]').forEach(runCount); } }); }, 2600);

  // ----- 3D tilt on feature cards (pointer-based only; no scroll hijacking) -----
  const fine = matchMedia('(pointer: fine)').matches;
  if (fine && !reduce) {
    document.querySelectorAll<HTMLElement>('#landing .fcard').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        card.style.transition = 'transform .12s ease-out';
        card.style.transform = `perspective(760px) rotateY(${px * 6}deg) rotateX(${-py * 6}deg) translateY(-6px)`;
      });
      card.addEventListener('pointerleave', () => {
        card.style.transition = 'transform .5s cubic-bezier(.2,.8,.2,1)';
        card.style.transform = '';
      });
    });
  }

  // re-run once fonts settle so counters/indicators measure correctly
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => window.dispatchEvent(new Event('resize')));
}
