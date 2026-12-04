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
