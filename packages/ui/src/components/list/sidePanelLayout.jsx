import React, { Suspense, useLayoutEffect, useRef, useState } from 'react';

/* 900px of content (was 1056, owner 29 Oct 2026: a laptop showed lists edge to edge with nothing beside them). */
const WIDE = 900;

const PANEL = 280; // 16rem and the 1.5rem gap before it

/*
 * The table's own width, measured with the table let go of the page's width
 * for a moment (it fills the page otherwise, sharing out the spare width). No table yet (still loading): no
 * panel yet either, so it never appears only to leave again.
 */
const tableNeeds = (root) => {
  const table = root?.querySelector('.ui-table');
  /* Still loading: wait. Loaded and empty (no table at all): nothing to make room for, so the panel may show. */
  if (!table) return root?.querySelector('[aria-busy="true"], .ui-skel') ? Infinity : 0;
  /* At its narrowest readable width, as the column fitter worked it out (wideTables.js: short columns whole,
     long ones wrapping down to 160px), so a note column no longer keeps the panel away. */
  if (table.dataset.needs) return Number(table.dataset.needs);
  const was = table.style.width;
  table.style.width = 'auto';
  const w = table.getBoundingClientRect().width;
  table.style.width = was;
  return w;
};

export function withSidePanel(Screen, Panel) {
  const Wrapped = (props) => {
    const ref = useRef(null);
    const main = useRef(null);
    const [wide, setWide] = useState(false);
    useLayoutEffect(() => {
      const el = ref.current;
      if (!el || typeof ResizeObserver === 'undefined') return undefined;
      const measure = () => {
        const w = el.getBoundingClientRect().width;
        setWide(w >= WIDE && w - PANEL >= tableNeeds(main.current));
      };
      measure();
      /* Measured again when the window changes and when the page's rows arrive or a tab swaps the table, at most every 80ms. */
      let timer = 0;
      const soon = () => { if (!timer) timer = setTimeout(() => { timer = 0; measure(); }, 80); };
      // Drop the side column immediately when it would squeeze the list during a resize.
      const ro = new ResizeObserver(([entry]) => {
        if (entry?.contentRect?.width < WIDE) setWide(false);
        else soon();
      });
      ro.observe(el);
      const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(soon);
      if (main.current) mo?.observe(main.current, { childList: true, subtree: true });
      return () => { ro.disconnect(); mo?.disconnect(); clearTimeout(timer); };
    }, []);
    return (
      <div ref={ref} className="ui-with-panel" data-panel={wide ? 'on' : undefined}>
        <div ref={main} className="ui-with-panel-main"><Screen {...props} /></div>
        {wide ? (
          <aside className="ui-side-panel" aria-label="About this list">
            {/* No date line and no quick links (People plan 8 Nov 2026, §3 rule 3): the panel carries data the page lacks, or it is not drawn. */}
            {/* Its own wait: a panel still loading never holds up the list. */}
            <Suspense fallback={null}><Panel {...props} /></Suspense>
          </aside>
        ) : null}
      </div>
    );
  };
  Wrapped.displayName = `WithSidePanel(${Screen.displayName || Screen.name || 'Screen'})`;
  return Wrapped;
}

/** "2h", "3d", "just now": how long ago, short enough for the right edge. */
export function ago(at) {
  const ms = Date.now() - new Date(at).getTime();
  if (!Number.isFinite(ms)) return '';
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}
