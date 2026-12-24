// Landing polish: 3D tilt on feature cards (pointer-based only).
// No wheel/scroll hijacking — native scrolling stays smooth. Reveals are handled in auth.js.
(() => {
  const landing = document.getElementById('landing');
  if (!landing) return;
  const fine = matchMedia('(pointer: fine)').matches;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (fine && !reduce) {
    document.querySelectorAll('#landing .fcard').forEach((card) => {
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
})();
