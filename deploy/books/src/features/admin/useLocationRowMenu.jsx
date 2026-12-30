import { useRef, useState } from 'react';
import { contextMenuAnchor, rowActionProps } from '../../components/table/rowActionProps';
import Popover from '../../components/ui/Popover';

export function useLocationRowMenu(open, edit, toggle, remove) {
  const [selected, setSelected] = useState(null);
  const anchor = useRef(null);
  const close = () => setSelected(null);
  const choose = action => () => {
    close();
    action(selected);
  };
  const props = item => ({
    ...rowActionProps((row, rect) => {
      anchor.current = contextMenuAnchor(row, rect);
      setSelected(item);
    }),
    className: 'cursor-pointer',
    onClick: event => {
      if (!event.target.closest('button')) open(item.id);
    },
  });
  const menu = selected && (
    <Popover anchorRef={anchor} onClose={close} minWidth={154} maxWidth={212}>
      <button type="button" className="report-menu-item" onClick={choose(edit)}>Edit</button>
      <button type="button" className="report-menu-item" onClick={choose(toggle)}>Mark {selected.isActive === false ? 'active' : 'inactive'}</button>
      <button type="button" className="report-menu-item" onClick={choose(item => remove(item.id))}>Delete</button>
    </Popover>
  );
  return { props, menu };
}
