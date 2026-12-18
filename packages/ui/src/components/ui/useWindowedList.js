import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Virtualizer, elementScroll, observeElementOffset, observeElementRect } from '@tanstack/react-virtual';

const empty = { offset: 0, count: 0, start: 0, end: 0 };

// TanStack's instance is mutable. Publish only the visible range and spacer
// sizes to React so memoized rows never have to read that instance.
function createRowWindow() {
  let snapshot = empty;
  const subscribers = new Set();
  const publish = (virtualizer) => {
    const visible = virtualizer.getVirtualItems();
    const first = visible[0];
    const last = visible[visible.length - 1];
    const offset = first?.index ?? 0;
    const start = first?.start ?? 0;
    const end = last ? Math.max(0, virtualizer.getTotalSize() - last.end) : 0;
    if (snapshot.offset === offset && snapshot.count === visible.length && snapshot.start === start && snapshot.end === end) return;
    snapshot = { offset, count: visible.length, start, end };
    subscribers.forEach((notify) => notify());
  };
  const defaults = { observeElementRect, observeElementOffset, scrollToFn: elementScroll, overscan: 8, onChange: publish };
  const virtualizer = new Virtualizer({ ...defaults, count: 0, enabled: false, getScrollElement: () => null, estimateSize: () => 0 });
  return {
    snapshot: () => snapshot,
    subscribe(notify) {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
    mount: () => virtualizer._didMount(),
    update(options) {
      virtualizer.setOptions({ ...defaults, ...options });
      virtualizer._willUpdate();
      publish(virtualizer);
    },
    scrollTo: (index) => virtualizer.scrollToIndex(index, { align: 'auto' }),
    measure: virtualizer.measureElement,
  };
}

export function useWindowedList(items, ref, enabled, estimate, rowKey) {
  const [store] = useState(createRowWindow);
  const range = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useLayoutEffect(() => store.mount(), [store]);
  useLayoutEffect(() => {
    store.update({
      enabled, count: items.length, getScrollElement: () => ref.current,
      getItemKey: (index) => rowKey(items[index]), estimateSize: () => estimate,
    });
  });
  return {
    // A phone list has no header. Mount a few cards to give the initially
    // empty viewport a height that ResizeObserver can measure.
    items: enabled ? items.slice(range.offset, range.offset + (range.count || 8)) : items,
    start: enabled ? range.start : 0,
    end: enabled ? range.end : 0,
    offset: enabled ? range.offset : 0,
    scrollTo: enabled ? store.scrollTo : null,
    measure: enabled ? store.measure : undefined,
  };
}
