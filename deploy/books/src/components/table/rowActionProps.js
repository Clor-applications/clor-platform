export function rowActionProps(open) {
  if (!open) return {};
  return {
    tabIndex: 0,
    onContextMenu(event) {
      if (event.defaultPrevented) return;
      event.preventDefault();
      open(event.currentTarget, { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY });
    },
    onKeyDown(event) {
      if (event.defaultPrevented || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
      event.preventDefault();
      open(event.currentTarget, event.target.getBoundingClientRect());
    },
  };
}

/** A pointer/keyboard anchor for the shared popover, retaining row focus. */
export function contextMenuAnchor(row, rect) {
  row?.focus?.({ preventScroll: true });
  return {
    getBoundingClientRect: () => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: 0, height: 0 }),
    contains: (target) => row?.contains?.(target) || false,
    focus: (options) => row?.focus?.(options),
  };
}

/** Dispatch from a row's native React event handlers. */
export function dispatchRowAction(event, open) {
  const keyboard = event.type === 'keydown';
  if (event.defaultPrevented || (keyboard && event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
  event.preventDefault();
  const rect = keyboard ? event.currentTarget.getBoundingClientRect() : { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY };
  open(event.currentTarget, rect);
}
