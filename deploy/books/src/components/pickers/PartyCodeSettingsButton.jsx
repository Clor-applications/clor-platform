import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import Drawer from '../ui/Drawer';
import CodeNumberingSettings from '../../features/settings/CodeNumberingSettings';

export default function PartyCodeSettingsButton({ currentCompany, db, setDb, kind, onSaved }) {
  const [open, setOpen] = useState(false);
  const [actionHost, setActionHost] = useState(null);
  return <>
    <button type="button" className="ui-btn ui-btn-secondary !px-2" title="Open Ledger codes" aria-label="Open Ledger codes" onClick={() => setOpen(true)}><Settings2 size={15} /></button>
    <Drawer open={open} onClose={() => setOpen(false)} title="Ledger codes" widthClass="ui-form-drawer party-code-numbering-drawer"
      actions={<div className="flex items-center gap-2" ref={setActionHost} />}>
      <CodeNumberingSettings db={db} setDb={setDb} currentCompany={currentCompany} initialKind={kind}
        embedded onSaved={onSaved} actionHost={actionHost} onCancel={() => setOpen(false)} />
    </Drawer>
  </>;
}
