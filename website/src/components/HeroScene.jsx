import React, { useEffect, useRef, useState } from 'react';

/*
 * The canvas for the hero's 3D scene. The scene's code (and three.js) loads
 * only in the browser, after the page's words are on screen; a browser with
 * no WebGL keeps the still backdrop the stylesheet draws.
 */
export default function HeroScene({ items, selected, onSelect, label }) {
  const canvas = useRef(null);
  const scene = useRef(null);
  const choose = useRef(onSelect);
  const [ready, setReady] = useState(false);
  choose.current = onSelect;

  useEffect(() => {
    let live = true;
    let made;
    import('./hero-scene.js')
      .then(({ createHeroScene }) => document.fonts.ready.then(() => createHeroScene))
      .then((createHeroScene) => {
        if (!live || !canvas.current) return;
        made = createHeroScene(canvas.current, { items, onSelect: (index) => choose.current?.(index) });
        scene.current = made;
        made.select(selected);
        setReady(true);
      })
      .catch(() => {});
    return () => {
      live = false;
      scene.current = null;
      made?.dispose();
    };
    // The scene is built once; later choices reach it through select().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scene.current?.select(selected);
  }, [selected]);

  return (
    <div className="nx-scene" data-ready={ready}>
      <canvas ref={canvas} role="img" aria-label={label} />
    </div>
  );
}
