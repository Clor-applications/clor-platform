import React, { useLayoutEffect, useState } from 'react';

/*
 * The underline slides from the tab you left to the one you chose, so the eye
 * follows the change of section. It measures the active tab after layout and
 * after any resize; without a measurement yet it is not drawn and the tab's
 * own underline shows instead.
 */
export function useTabIndicator(listRef, activeKey) {
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const place = () => {
      const tab = list.querySelector('[role="tab"][aria-selected="true"]');
      setBox(tab ? {
        left: tab.offsetLeft,
        width: tab.offsetWidth,
        // A wrapping list can have the active tab above its last line.
        y: tab.offsetTop + tab.offsetHeight - list.clientHeight,
      } : null);
    };
    place();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    ro?.observe(list);
    // Counts can change a tab’s size without changing the outer list.
    list.querySelectorAll('[role="tab"]').forEach((tab) => ro?.observe(tab));
    return () => ro?.disconnect();
  }, [listRef, activeKey]);
  if (!box) return null;
  /* Moved and stretched with transform alone, so the slide never animates layout (width); a 100px line scaled
     to the tab's width. Every app but Books, which keeps its own (interaction audit 21 Nov 2026). */
  if (typeof document !== 'undefined' && document.documentElement.dataset.palette !== 'indigo') {
    return <span className="ui-tab-indicator" data-scaled="" aria-hidden="true" style={{ width: 100, transformOrigin: '0 0', transform: `translate(${box.left}px, ${box.y}px) scaleX(${box.width / 100})` }} />;
  }
  return <span className="ui-tab-indicator" aria-hidden="true" style={{ transform: `translate(${box.left}px, ${box.y}px)`, width: box.width }} />;
}
