// Landing "luxury" motion: smooth inertia scroll (desktop), blob parallax, card tilt.
// Everything degrades gracefully: touch + reduced-motion keep native scrolling and static layout.
(() => {
  const landing = document.getElementById('landing');
  if (!landing) return;
  const fine = matchMedia('(pointer: fine)').matches;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const blobs = [...document.querySelectorAll('#landing .blob')];
  const hero = document.querySelector('#landing .hero');

  // ---- smooth inertia wheel scroll (desktop only) ----
  if (fine && !reduce) {
    let target = landing.scrollTop, cur = target, animating = false;
    const max = () => landing.scrollHeight - landing.clientHeight;
    const clamp = (v) => Math.max(0, Math.min(max(), v));
    const loop = () => {
      cur += (target - cur) * 0.13;
      if (Math.abs(target - cur) < 0.4) { cur = target; landing.scrollTop = cur; animating = false; return; }
      landing.scrollTop = cur;
      requestAnimationFrame(loop);
    };
    landing.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return;                       // let browser zoom through
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return; // horizontal gestures: native
      e.preventDefault();
      if (!animating) target = landing.scrollTop;
      target = clamp(target + e.deltaY);
      if (!animating) { animating = true; requestAnimationFrame(loop); }
    }, { passive: false });
    // stay in sync when scrolled by keyboard / touch / anchor
    landing.addEventListener('scroll', () => { if (!animating) { target = cur = landing.scrollTop; } }, { passive: true });
  }

  // ---- parallax + hero drift on scroll ----
  let raf = 0;
  const apply = () => {
    raf = 0;
    const st = landing.scrollTop;
    if (reduce) return;
    blobs.forEach((b, i) => { b.style.marginTop = (st * (0.04 + i * 0.05)).toFixed(1) + 'px'; });
    if (hero) hero.style.transform = st < 900 ? `translateY(${(st * 0.06).toFixed(1)}px)` : '';
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(apply); };
  landing.addEventListener('scroll', onScroll, { passive: true });
  apply();

  // ---- 3D tilt on feature cards (desktop, pointer fine) ----
  if (fine && !reduce) {
    document.querySelectorAll('#landing .fcard').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        card.style.transition = 'transform .12s ease-out';
        card.style.transform = `perspective(760px) rotateY(${px * 8}deg) rotateX(${-py * 8}deg) translateY(-6px)`;
      });
      card.addEventListener('pointerleave', () => {
        card.style.transition = 'transform .5s cubic-bezier(.2,.8,.2,1)';
        card.style.transform = '';
      });
    });
  }
})();
