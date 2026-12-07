/*
 * Slow motes of light rising over the tower photograph, drawn on a 2D canvas.
 * Shared by the Home hero and the product pages' heroes. Returns a function
 * that stops it. Not drawn under reduced motion; paused while off screen.
 */
export function startMotes(canvas) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const pen = canvas.getContext('2d');
  let wide = 0;
  let high = 0;
  let frame = 0;
  let visible = true;
  let last = performance.now();
  const motes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), size: 0.6 + Math.random() * 1.8, speed: 0.012 + Math.random() * 0.03, sway: Math.random() * 6.28, warm: Math.random() < 0.7 }));

  function size() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    wide = canvas.clientWidth;
    high = canvas.clientHeight;
    canvas.width = wide * ratio;
    canvas.height = high * ratio;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  function tick(now) {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    pen.clearRect(0, 0, wide, high);
    pen.globalCompositeOperation = 'lighter';
    for (const mote of motes) {
      mote.y -= mote.speed * dt;
      mote.sway += dt * 0.6;
      if (mote.y < -0.02) {
        mote.y = 1.02;
        mote.x = Math.random();
      }
      const x = (mote.x + Math.sin(mote.sway) * 0.008) * wide;
      const y = mote.y * high;
      const fade = 0.25 + 0.45 * Math.sin(mote.sway * 1.7) ** 2;
      pen.fillStyle = mote.warm ? `rgba(255, 170, 90, ${fade.toFixed(3)})` : `rgba(140, 185, 255, ${fade.toFixed(3)})`;
      pen.beginPath();
      pen.arc(x, y, mote.size, 0, 6.2832);
      pen.fill();
    }
    if (visible) frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  const sizes = new ResizeObserver(size);
  sizes.observe(canvas);
  const sight = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
  });
  sight.observe(canvas);
  size();
  wake();
  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    sight.disconnect();
  };
}
